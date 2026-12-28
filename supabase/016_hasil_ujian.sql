-- =====================================================================
-- 016 — Hasil Ujian: daftar nilai, detail jawaban, koreksi essay,
--       hitung ulang nilai, ulang ujian siswa.
-- Akses: operator semua jadwal; guru pemilik bank soal / pembuat jadwal.
-- Nilai essay diisi 0–100 per soal (disimpan di jawaban.skor sebagai 0–1).
-- =====================================================================

-- ---------- bantu ----------------------------------------------------------
create or replace function _terisi(p jsonb) returns boolean
language sql immutable set search_path = public as $$
  select p is not null and p not in ('null'::jsonb, '[]'::jsonb, '{}'::jsonb)
         and not (jsonb_typeof(p) = 'string' and btrim(p #>> '{}') = '')
$$;

create or replace function _boleh_nilai(p_ujian_id bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select peran_saya() = 'operator' or exists (
    select 1 from ujian u join bank_soal b on b.id = u.bank_soal_id
     where u.id = p_ujian_id and guru_saya() is not null
       and (b.guru_id = guru_saya() or u.dibuat_guru_id = guru_saya()))
$$;

-- ---------- penilaian (menggantikan versi 015: essay ikut dihitung) --------
-- Tiap tipe punya bobot% dari komposisi bank soal; tanpa komposisi, semua
-- soal sama nilainya. nilai_akhir kosong selama masih ada essay terjawab
-- yang belum dinilai (essay kosong otomatis 0).
create or replace function _nilai_hasil(p_hasil_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare
  h hasil_ujian;
  v_komp jsonb;
  v_oto numeric;
  v_essay numeric;
  v_ada_essay boolean;
  v_belum bigint;
begin
  select * into h from hasil_ujian where id = p_hasil_id;
  if not found then return; end if;
  select b.komposisi into v_komp
    from ujian u join bank_soal b on b.id = u.bank_soal_id where u.id = h.ujian_id;

  update jawaban j set skor = _skor_soal(s.tipe::text, s.kunci, j.jawaban)
    from soal s where s.id = j.soal_id and j.hasil_id = p_hasil_id and s.tipe <> 'essay';

  with t as (
    select s.tipe::text as tipe, count(*) as n,
           coalesce(sum(case when s.tipe = 'essay' and not _terisi(j.jawaban) then 0 else j.skor end), 0) as sk,
           count(*) filter (where s.tipe = 'essay' and _terisi(j.jawaban) and j.skor is null) as belum
      from jsonb_array_elements(h.urutan) e
      join soal s on s.id = (e ->> 's')::bigint
      left join jawaban j on j.hasil_id = p_hasil_id and j.soal_id = s.id
     group by 1
  ), tot as (
    select coalesce(sum(coalesce((v_komp -> tipe ->> 'bobot')::numeric, 0)), 0) as bb, sum(n) as nn from t
  ), w as (
    select t.tipe, t.sk / t.n * case when tot.bb > 0 then coalesce((v_komp -> t.tipe ->> 'bobot')::numeric, 0)
                                     else t.n / tot.nn * 100 end as bagian, t.belum
      from t, tot
  )
  select coalesce(sum(bagian) filter (where tipe <> 'essay'), 0),
         sum(bagian) filter (where tipe = 'essay'),
         bool_or(tipe = 'essay'),
         coalesce(sum(belum), 0)
    into v_oto, v_essay, v_ada_essay, v_belum
    from w;

  update hasil_ujian
     set nilai_otomatis = round(coalesce(v_oto, 0), 2),
         nilai_essay    = case when coalesce(v_ada_essay, false) then round(coalesce(v_essay, 0), 2) end,
         nilai_akhir    = case when v_belum > 0 then null
                               else round(coalesce(v_oto, 0) + coalesce(v_essay, 0), 2) end
   where id = p_hasil_id;
end $$;

-- ---------- daftar hasil per jadwal -----------------------------------------
create or replace function daftar_hasil(p_ujian_id bigint) returns json
language plpgsql security definer set search_path = public as $$
declare
  u ujian;
begin
  select * into u from ujian where id = p_ujian_id;
  if not found then raise exception 'Jadwal tidak ditemukan.'; end if;
  if not _boleh_nilai(u.id) then raise exception 'Anda tidak punya akses ke hasil jadwal ini.'; end if;
  perform _tutup_kadaluarsa(u.id, null);

  return json_build_object(
    'ujian', (select json_build_object(
                'id', u.id, 'tanggal', u.tanggal, 'kode', b.kode, 'mapel', m.nama, 'bahasa', b.bahasa,
                'jenis', j.nama, 'komposisi', b.komposisi,
                'ada_essay', exists (select 1 from soal s where s.bank_soal_id = b.id and s.tipe = 'essay'))
                from bank_soal b left join mapel m on m.id = b.mapel_id
                left join jenis_ujian j on j.id = u.jenis_ujian_id
               where b.id = u.bank_soal_id),
    'siswa', coalesce((
      select json_agg(t order by t.kelas nulls last, t.nama)
        from (
          select s.id as siswa_id, s.nisn, s.nama, k.nama as kelas, h.id as hasil_id,
                 coalesce(h.status::text, 'belum') as status, h.mulai, h.selesai,
                 h.nilai_otomatis, h.nilai_essay, h.nilai_akhir,
                 case when h.id is not null then jsonb_array_length(h.urutan) end as total,
                 x.benar, x.salah, x.kosong, x.essay_belum
            from siswa s
            left join kelas k on k.id = s.kelas_id
            left join hasil_ujian h on h.ujian_id = u.id and h.siswa_id = s.id
            left join lateral (
              select count(*) filter (where so.tipe <> 'essay' and jw.skor >= 1) as benar,
                     count(*) filter (where so.tipe <> 'essay' and _terisi(jw.jawaban) and coalesce(jw.skor, 0) < 1) as salah,
                     count(*) filter (where not coalesce(_terisi(jw.jawaban), false)) as kosong,
                     count(*) filter (where so.tipe = 'essay' and _terisi(jw.jawaban) and jw.skor is null) as essay_belum
                from jsonb_array_elements(h.urutan) e
                join soal so on so.id = (e ->> 's')::bigint
                left join jawaban jw on jw.hasil_id = h.id and jw.soal_id = so.id
            ) x on h.id is not null
           where h.id is not null or (s.aktif and s.kelas_id = any (u.kelas_ids))
        ) t), '[]'::json));
end $$;

-- ---------- detail jawaban satu siswa (dengan kunci) ------------------------
create or replace function detail_hasil(p_hasil_id bigint) returns json
language plpgsql security definer set search_path = public as $$
declare
  h hasil_ujian;
begin
  select * into h from hasil_ujian where id = p_hasil_id;
  if not found then raise exception 'Hasil ujian tidak ditemukan.'; end if;
  if not _boleh_nilai(h.ujian_id) then raise exception 'Anda tidak punya akses ke hasil ini.'; end if;

  return json_build_object(
    'hasil', json_build_object('id', h.id, 'status', h.status, 'mulai', h.mulai, 'selesai', h.selesai,
                               'nilai_otomatis', h.nilai_otomatis, 'nilai_essay', h.nilai_essay, 'nilai_akhir', h.nilai_akhir),
    'siswa', (select json_build_object('nama', s.nama, 'nisn', s.nisn, 'kelas', k.nama)
                from siswa s left join kelas k on k.id = s.kelas_id where s.id = h.siswa_id),
    'bahasa', (select b.bahasa from ujian u join bank_soal b on b.id = u.bank_soal_id where u.id = h.ujian_id),
    'soal', coalesce((
      select json_agg(json_build_object(
               'no', e.n, 'id', s.id, 'nomor', s.nomor, 'tipe', s.tipe, 'pertanyaan', s.pertanyaan,
               'opsi', s.opsi, 'kunci', s.kunci, 'o', e.v -> 'o',
               'jawaban', j.jawaban, 'ragu', coalesce(j.ragu, false), 'skor', j.skor) order by e.n)
        from jsonb_array_elements(h.urutan) with ordinality as e(v, n)
        join soal s on s.id = (e.v ->> 's')::bigint
        left join jawaban j on j.hasil_id = h.id and j.soal_id = s.id), '[]'::json));
end $$;

-- ---------- nilai essay: p_data = [{"s": soal_id, "n": 0..100 | null}] -------
create or replace function nilai_essay(p_hasil_id bigint, p_data jsonb) returns json
language plpgsql security definer set search_path = public as $$
declare
  h hasil_ujian;
  e jsonb;
  v_soal bigint;
  v_n numeric;
begin
  select * into h from hasil_ujian where id = p_hasil_id for update;
  if not found then raise exception 'Hasil ujian tidak ditemukan.'; end if;
  if not _boleh_nilai(h.ujian_id) then raise exception 'Anda tidak punya akses ke hasil ini.'; end if;
  if h.status <> 'selesai' then raise exception 'Siswa belum selesai mengerjakan.'; end if;
  if jsonb_typeof(p_data) <> 'array' or jsonb_array_length(p_data) > 200 then raise exception 'Data tidak valid.'; end if;

  for e in select * from jsonb_array_elements(p_data) loop
    v_soal := (e ->> 's')::bigint;
    v_n := (e ->> 'n')::numeric;
    if v_n is not null and (v_n < 0 or v_n > 100 or v_n <> trunc(v_n)) then
      raise exception 'Nilai essay harus bilangan bulat 0–100.';
    end if;
    if not exists (select 1 from jsonb_array_elements(h.urutan) x
                     join soal s on s.id = (x ->> 's')::bigint
                    where s.id = v_soal and s.tipe = 'essay') then
      raise exception 'Soal essay tidak ditemukan pada ujian ini.';
    end if;
    insert into jawaban (hasil_id, soal_id, jawaban, skor)
    values (h.id, v_soal, null, v_n / 100)
    on conflict (hasil_id, soal_id) do update set skor = excluded.skor;
  end loop;

  perform _nilai_hasil(h.id);
  return (select json_build_object('ok', true, 'nilai_otomatis', nilai_otomatis,
                                   'nilai_essay', nilai_essay, 'nilai_akhir', nilai_akhir)
            from hasil_ujian where id = h.id);
end $$;

-- ---------- hitung ulang semua nilai satu jadwal (mis. setelah kunci diperbaiki)
create or replace function hitung_ulang_nilai(p_ujian_id bigint) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_id bigint;
  v_n int := 0;
begin
  if not _boleh_nilai(p_ujian_id) then raise exception 'Anda tidak punya akses ke jadwal ini.'; end if;
  perform _tutup_kadaluarsa(p_ujian_id, null);
  for v_id in select id from hasil_ujian where ujian_id = p_ujian_id and status = 'selesai' loop
    perform _nilai_hasil(v_id);
    v_n := v_n + 1;
  end loop;
  return json_build_object('ok', true, 'jumlah', v_n);
end $$;

-- ---------- ulang ujian: hapus hasil & jawaban siswa agar bisa mengerjakan lagi
create or replace function ulang_ujian_siswa(p_ujian_id bigint, p_siswa_id bigint) returns json
language plpgsql security definer set search_path = public as $$
begin
  if not _boleh_nilai(p_ujian_id) then raise exception 'Anda tidak punya akses ke jadwal ini.'; end if;
  delete from hasil_ujian where ujian_id = p_ujian_id and siswa_id = p_siswa_id;
  return json_build_object('ok', true);
end $$;

-- ---------- hak akses fungsi -------------------------------------------------
revoke all on function _terisi(jsonb), _boleh_nilai(bigint), _nilai_hasil(bigint)
  from public, anon, authenticated;
revoke all on function daftar_hasil(bigint), detail_hasil(bigint), nilai_essay(bigint, jsonb),
  hitung_ulang_nilai(bigint), ulang_ujian_siswa(bigint, bigint) from public, anon;
grant execute on function daftar_hasil(bigint), detail_hasil(bigint), nilai_essay(bigint, jsonb),
  hitung_ulang_nilai(bigint), ulang_ujian_siswa(bigint, bigint) to authenticated;
