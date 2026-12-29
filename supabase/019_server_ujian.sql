-- =====================================================================
-- 019 — Server Ujian lokal (offline di lab)
--   Keputusan Amed (2026-12-29):
--   - aplikasi = folder portable di laptop operator; siswa lewat WiFi/LAN lab
--   - operator memilih jadwal saat mengunduh paket; jadwal yang diunduh
--     DIKUNCI di online (siswa tidak bisa ujian online untuk jadwal itu)
--   - hasil dikirim otomatis selama ada internet + tombol "Kirim hasil sekarang"
--   - token di Server Ujian berganti tiap 30 menit (diatur Server Ujian)
--
--   Paket TIDAK berisi kunci jawaban: Server Ujian hanya menyimpan jawaban,
--   penilaian tetap dihitung di database ini saat hasil dikirim.
--   Semua fungsi di sini hanya untuk operator.
-- =====================================================================

alter table ujian
  add column if not exists lokal         boolean not null default false, -- dikerjakan di Server Ujian
  add column if not exists lokal_server  text,                           -- nama Server Ujian terakhir yang mengunduh
  add column if not exists lokal_diunduh timestamptz;

alter table hasil_ujian
  add column if not exists dari_lokal boolean not null default false;   -- hasil kiriman Server Ujian

-- ---------- siswa online: jadwal Server Ujian tidak tampil & tidak bisa dimulai ----------
create or replace function siswa_daftar_ujian(p_token text) returns json
language plpgsql security definer set search_path = public as $$
declare
  r siswa_sesi;
  v siswa;
  v_hari date := (now() at time zone 'Asia/Jakarta')::date;
begin
  r := _siswa_sesi(p_token);
  if r.siswa_id is null then return _gagal('Sesi login berakhir. Silakan login lagi.', true); end if;
  select * into v from siswa where id = r.siswa_id and aktif;
  if not found then return _gagal('Akun siswa tidak aktif.', true); end if;
  perform _tutup_kadaluarsa(null, v.id);

  return json_build_object(
    'ok', true,
    'sekarang', now(),
    'siswa', json_build_object('nama', v.nama, 'nisn', v.nisn, 'kelas', (select nama from kelas where id = v.kelas_id)),
    'sekolah', (select json_build_object('nama', nama, 'logo', logo) from sekolah where id = 1),
    'ujian', coalesce((
      select json_agg(x order by x.mulai nulls last, x.id)
        from (
          select u.id, m.nama as mapel, j.nama as jenis, u.durasi_menit as durasi,
                 (select count(*) from soal where bank_soal_id = u.bank_soal_id) as jumlah,
                 w.mulai, w.akhir, w.harian, u.pakai_token, b.status = 'siap' as siap,
                 coalesce(h.status::text, 'belum') as status, h.batas
            from ujian u
            join bank_soal b on b.id = u.bank_soal_id
            join mapel m on m.id = b.mapel_id
            join jenis_ujian j on j.id = u.jenis_ujian_id
            cross join lateral _waktu_ujian(u.id, v.id) w
            left join hasil_ujian h on h.ujian_id = u.id and h.siswa_id = v.id
           where u.periode_id = (select id from periode where aktif)
             and u.aktif and not u.lokal and u.tanggal = v_hari and v.kelas_id = any (u.kelas_ids)
        ) x), '[]'::json));
end $$;

create or replace function siswa_mulai(p_token text, p_ujian_id bigint, p_kode text) returns json
language plpgsql security definer set search_path = public as $$
declare
  r siswa_sesi;
  v siswa;
  u ujian;
  b bank_soal;
  w record;
  h hasil_ujian;
  v_urut jsonb;
  v_token_ok boolean;
  v_ada boolean;
begin
  r := _siswa_sesi(p_token);
  if r.siswa_id is null then return _gagal('Sesi login berakhir. Silakan login lagi.', true); end if;
  select * into v from siswa where id = r.siswa_id and aktif;
  if not found then return _gagal('Akun siswa tidak aktif.', true); end if;

  select * into u from ujian where id = p_ujian_id;
  if not found or not u.aktif
     or u.periode_id is distinct from (select id from periode where aktif)
     or u.tanggal <> (now() at time zone 'Asia/Jakarta')::date
     or not (v.kelas_id = any (u.kelas_ids)) then
    return _gagal('Ujian ini tidak tersedia untuk Anda hari ini.');
  end if;
  if u.lokal then
    return _gagal('Ujian ini dikerjakan di Server Ujian lab, bukan lewat internet. Hubungi pengawas.');
  end if;
  select * into b from bank_soal where id = u.bank_soal_id;
  if b.status <> 'siap' then return _gagal('Soal ujian ini belum siap. Hubungi pengawas.'); end if;

  select * into w from _waktu_ujian(u.id, v.id);
  if w.mulai is null then return _gagal('Anda belum diatur ruang/sesi ujian. Hubungi operator.'); end if;

  v_token_ok := not u.pakai_token
                or (u.token is not null and upper(trim(coalesce(p_kode, ''))) = u.token);

  select * into h from hasil_ujian where ujian_id = u.id and siswa_id = v.id for update;
  v_ada := found;
  if v_ada and h.status = 'selesai' then
    return _gagal('Anda sudah menyelesaikan ujian ini.');
  elsif v_ada and h.status = 'mengerjakan' then
    if h.batas < now() then
      perform _selesaikan(h.id, h.batas);
      return _gagal('Waktu ujian Anda sudah habis.');
    end if;
    if h.perangkat is not null and h.perangkat <> r.perangkat then
      return _gagal('Ujian ini sedang dikerjakan di perangkat lain. Minta pengawas untuk me-reset login Anda.');
    end if;
    if h.perangkat is null then
      if not v_token_ok then
        return _gagal(case when u.token is null then 'Token belum dibuat. Hubungi pengawas.' else 'Token salah.' end);
      end if;
      update hasil_ujian set perangkat = r.perangkat where id = h.id returning * into h;
    end if;
  else
    if now() < w.mulai then
      return _gagal('Ujian belum dimulai. Mulai pukul ' || to_char(w.mulai at time zone 'Asia/Jakarta', 'HH24:MI') || '.');
    end if;
    if now() >= w.akhir then return _gagal('Waktu ujian ini sudah berakhir.'); end if;
    if not v_token_ok then
      return _gagal(case when u.token is null then 'Token belum dibuat. Hubungi pengawas.' else 'Token salah.' end);
    end if;

    select coalesce(jsonb_agg(jsonb_build_object('s', x.id, 'o', x.o) order by x.g, x.r), '[]')
      into v_urut
      from (
        select s.id,
               case when u.acak_soal
                    then array_position(array['pg','pg_kompleks','benar_salah','menjodohkan','isian','essay'], s.tipe::text)
                    else 0 end as g,
               case when u.acak_soal then random() else s.nomor end as r,
               case when u.acak_opsi and s.tipe in ('pg', 'pg_kompleks') and jsonb_typeof(s.opsi) = 'array'
                      then (select jsonb_agg(o -> 'kode' order by random()) from jsonb_array_elements(s.opsi) o)
                    when s.tipe = 'menjodohkan' and jsonb_typeof(s.opsi -> 'kanan') = 'array'
                      then (select jsonb_agg(o -> 'kode' order by random()) from jsonb_array_elements(s.opsi -> 'kanan') o)
                    else null end as o
          from soal s where s.bank_soal_id = u.bank_soal_id
      ) x;
    if jsonb_array_length(v_urut) = 0 then return _gagal('Bank soal ini belum berisi soal.'); end if;

    if v_ada then
      update hasil_ujian
         set status = 'mengerjakan', mulai = now(), perangkat = r.perangkat, urutan = v_urut,
             batas = case when w.harian then least(now() + make_interval(mins => u.durasi_menit), w.akhir) else w.akhir end
       where id = h.id returning * into h;
    else
      insert into hasil_ujian (ujian_id, siswa_id, mulai, status, perangkat, urutan, batas)
      values (u.id, v.id, now(), 'mengerjakan', r.perangkat, v_urut,
              case when w.harian then least(now() + make_interval(mins => u.durasi_menit), w.akhir) else w.akhir end)
      returning * into h;
    end if;
  end if;

  return json_build_object(
    'ok', true,
    'hasil_id', h.id,
    'batas', h.batas,
    'sekarang', now(),
    'bahasa', coalesce(b.bahasa, 'id'),
    'mapel', (select nama from mapel where id = b.mapel_id),
    'jenis', (select nama from jenis_ujian where id = u.jenis_ujian_id),
    'soal', (select json_agg(json_build_object('id', s.id, 'tipe', s.tipe, 'pertanyaan', s.pertanyaan,
                                               'opsi', s.opsi, 'o', e.val -> 'o') order by e.idx)
               from jsonb_array_elements(h.urutan) with ordinality e(val, idx)
               join soal s on s.id = (e.val ->> 's')::bigint),
    'jawaban', coalesce((select json_object_agg(j.soal_id, json_build_object('j', j.jawaban, 'r', j.ragu))
                           from jawaban j where j.hasil_id = h.id), '{}'::json));
end $$;

-- ---------- daftar jadwal untuk dipilih di Server Ujian ----------
create or replace function server_ujian_jadwal(p_dari date, p_sampai date) returns json
language plpgsql security definer set search_path = public as $$
begin
  if peran_saya() is distinct from 'operator' then raise exception 'Hanya operator.'; end if;
  return coalesce((
    select json_agg(json_build_object(
             'id', u.id, 'tanggal', u.tanggal, 'jam_ke', u.jam_ke, 'mapel', m.nama, 'jenis', j.nama,
             'kode', b.kode, 'siap', b.status = 'siap', 'harian', u.dibuat_guru_id is not null,
             'jumlah_soal', (select count(*) from soal s where s.bank_soal_id = b.id),
             'kelas', (select string_agg(k.nama, ', ' order by k.tingkat, k.nama) from kelas k where k.id = any (u.kelas_ids)),
             'lokal', u.lokal, 'lokal_server', u.lokal_server, 'lokal_diunduh', u.lokal_diunduh,
             'online_mengerjakan', (select count(*) from hasil_ujian h where h.ujian_id = u.id and h.status = 'mengerjakan' and not h.dari_lokal),
             'online_selesai', (select count(*) from hasil_ujian h where h.ujian_id = u.id and h.status = 'selesai' and not h.dari_lokal))
           order by u.tanggal, coalesce(u.jam_ke, 1), u.id)
      from ujian u
      join bank_soal b on b.id = u.bank_soal_id
      join mapel m on m.id = b.mapel_id
      join jenis_ujian j on j.id = u.jenis_ujian_id
     where u.periode_id = (select id from periode where aktif) and u.aktif
       and u.tanggal between p_dari and p_sampai), '[]'::json);
end $$;

-- ---------- unduh paket (sekaligus mengunci jadwal di online) ----------
create or replace function server_ujian_paket(p_ujian_ids bigint[], p_server text) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_per bigint := (select id from periode where aktif);
  v_bad text;
  v_kelas bigint[];
begin
  if peran_saya() is distinct from 'operator' then raise exception 'Hanya operator.'; end if;
  if coalesce(cardinality(p_ujian_ids), 0) = 0 then raise exception 'Pilih minimal satu jadwal.'; end if;
  p_server := left(trim(coalesce(p_server, '')), 60);
  if p_server = '' then raise exception 'Nama Server Ujian wajib diisi.'; end if;

  select string_agg(coalesce(m.nama, b.kode) || ' (' || to_char(u.tanggal, 'DD-MM-YYYY') || ')', ', ') into v_bad
    from ujian u join bank_soal b on b.id = u.bank_soal_id left join mapel m on m.id = b.mapel_id
   where u.id = any (p_ujian_ids) and (b.status <> 'siap' or not u.aktif or u.periode_id is distinct from v_per);
  if v_bad is not null then raise exception 'Bank soal belum Siap / jadwal tidak aktif: %', v_bad; end if;
  if (select count(*) from ujian where id = any (p_ujian_ids)) <> cardinality(p_ujian_ids) then
    raise exception 'Sebagian jadwal tidak ditemukan. Muat ulang daftar jadwal.';
  end if;

  perform _tutup_kadaluarsa(i, null) from unnest(p_ujian_ids) i;
  select string_agg(distinct coalesce(m.nama, b.kode), ', ') into v_bad
    from hasil_ujian h join ujian u on u.id = h.ujian_id join bank_soal b on b.id = u.bank_soal_id
    left join mapel m on m.id = b.mapel_id
   where h.ujian_id = any (p_ujian_ids) and h.status = 'mengerjakan' and not h.dari_lokal;
  if v_bad is not null then
    raise exception 'Masih ada siswa yang sedang mengerjakan secara online: %. Tunggu selesai atau selesaikan di Status Siswa.', v_bad;
  end if;

  update ujian set lokal = true, lokal_server = p_server, lokal_diunduh = now() where id = any (p_ujian_ids);
  select array_agg(distinct k) into v_kelas from ujian u, unnest(u.kelas_ids) k where u.id = any (p_ujian_ids);

  return json_build_object(
    'diunduh', now(),
    'periode', (select json_build_object('id', id, 'tahun', tahun, 'semester', semester) from periode where id = v_per),
    'sekolah', (select json_build_object('nama', nama, 'logo', logo) from sekolah where id = 1),
    'ujian', (
      select json_agg(json_build_object(
               'id', u.id, 'tanggal', u.tanggal, 'jam_mulai', u.jam_mulai, 'jam_ke', u.jam_ke,
               'durasi', u.durasi_menit, 'acak_soal', u.acak_soal, 'acak_opsi', u.acak_opsi,
               'pakai_token', u.pakai_token, 'harian', u.dibuat_guru_id is not null, 'kelas_ids', u.kelas_ids,
               'mapel', m.nama, 'jenis', j.nama, 'kode', b.kode, 'bahasa', coalesce(b.bahasa, 'id'),
               -- menit dari jam mulai sesi (sama dengan _waktu_ujian / Alokasi Waktu)
               'offset', (select coalesce(sum(g.jd) filter (where g.k <= coalesce(u.jam_ke, 1)), 0)
                               + coalesce(sum(g.dur) filter (where g.k < coalesce(u.jam_ke, 1)), 0)
                            from (select coalesce(x.jam_ke, 1) k, max(x.durasi_menit) dur, max(x.jeda_menit) jd
                                    from ujian x where x.periode_id = u.periode_id and x.tanggal = u.tanggal and x.aktif
                                   group by 1) g),
               -- soal TANPA kunci jawaban
               'soal', (select coalesce(json_agg(json_build_object('id', s.id, 'nomor', s.nomor, 'tipe', s.tipe,
                                                                   'pertanyaan', s.pertanyaan, 'opsi', s.opsi) order by s.nomor), '[]'::json)
                          from soal s where s.bank_soal_id = b.id),
               -- siswa yang sudah selesai secara online tidak boleh mengulang di lab
               'selesai_online', (select coalesce(json_agg(h.siswa_id), '[]'::json) from hasil_ujian h
                                   where h.ujian_id = u.id and h.status = 'selesai' and not h.dari_lokal))
             order by u.tanggal, coalesce(u.jam_ke, 1), u.id)
        from ujian u
        join bank_soal b on b.id = u.bank_soal_id
        left join mapel m on m.id = b.mapel_id
        left join jenis_ujian j on j.id = u.jenis_ujian_id
       where u.id = any (p_ujian_ids)),
    'kelas', (select coalesce(json_agg(json_build_object('id', k.id, 'nama', k.nama)), '[]'::json) from kelas k where k.id = any (v_kelas)),
    'siswa', (select coalesce(json_agg(json_build_object('id', s.id, 'nisn', s.nisn, 'nama', s.nama, 'kelas_id', s.kelas_id,
                                                         'password', s.password_ujian)), '[]'::json)
                from siswa s where s.aktif and s.kelas_id = any (v_kelas) and coalesce(s.nisn, '') <> ''),
    'peserta', (select coalesce(json_agg(json_build_object('siswa_id', p.siswa_id, 'ruang_id', p.ruang_id,
                                                           'sesi_id', p.sesi_id, 'urut', p.urut)), '[]'::json)
                  from peserta p join siswa s on s.id = p.siswa_id
                 where p.periode_id = v_per and s.kelas_id = any (v_kelas)),
    'ruang', (select coalesce(json_agg(json_build_object('id', id, 'kode', kode, 'nama', nama)), '[]'::json) from ruang),
    'sesi', (select coalesce(json_agg(json_build_object('id', id, 'nama', nama, 'jam_mulai', jam_mulai)), '[]'::json) from sesi));
end $$;

-- ---------- lepas kunci: jadwal kembali dikerjakan online ----------
create or replace function server_ujian_lepas(p_ujian_ids bigint[]) returns json
language plpgsql security definer set search_path = public as $$
declare
  n int;
begin
  if peran_saya() is distinct from 'operator' then raise exception 'Hanya operator.'; end if;
  update ujian set lokal = false where id = any (p_ujian_ids) and lokal;
  get diagnostics n = row_count;
  return json_build_object('ok', true, 'jumlah', n);
end $$;

-- ---------- terima hasil dari Server Ujian ----------
-- p_data = [{ujian_id, siswa_id, status, mulai, selesai, batas, urutan, jawaban:[{s, j, r}]}]
create or replace function server_ujian_kirim(p_data jsonb) returns json
language plpgsql security definer set search_path = public as $$
declare
  x jsonb;
  h hasil_ujian;
  v_status status_hasil;
  v_diterima int := 0;
  v_tolak jsonb := '[]';
  v_uid bigint;
  v_sid bigint;
begin
  if peran_saya() is distinct from 'operator' then raise exception 'Hanya operator.'; end if;
  if jsonb_typeof(p_data) is distinct from 'array' or jsonb_array_length(p_data) > 200 then
    raise exception 'Data hasil tidak valid.';
  end if;

  for x in select * from jsonb_array_elements(p_data) loop
    v_uid := (x ->> 'ujian_id')::bigint;
    v_sid := (x ->> 'siswa_id')::bigint;
    v_status := case x ->> 'status' when 'selesai' then 'selesai'::status_hasil else 'mengerjakan'::status_hasil end;

    if not exists (select 1 from ujian where id = v_uid) or not exists (select 1 from siswa where id = v_sid) then
      v_tolak := v_tolak || jsonb_build_object('ujian_id', v_uid, 'siswa_id', v_sid, 'alasan', 'Jadwal/siswa tidak ada di online.');
      continue;
    end if;

    select * into h from hasil_ujian where ujian_id = v_uid and siswa_id = v_sid for update;
    if found and not h.dari_lokal and h.status <> 'belum' then
      v_tolak := v_tolak || jsonb_build_object('ujian_id', v_uid, 'siswa_id', v_sid, 'alasan', 'Siswa ini sudah ujian secara online.');
      continue;
    end if;

    if found then
      update hasil_ujian
         set status = v_status, mulai = (x ->> 'mulai')::timestamptz, selesai = (x ->> 'selesai')::timestamptz,
             batas = (x ->> 'batas')::timestamptz, urutan = coalesce(x -> 'urutan', '[]'), perangkat = null,
             diperbarui = now(), dikirim = now(), dari_lokal = true
       where id = h.id returning * into h;
    else
      insert into hasil_ujian (ujian_id, siswa_id, mulai, selesai, batas, status, urutan, diperbarui, dikirim, dari_lokal)
      values (v_uid, v_sid, (x ->> 'mulai')::timestamptz, (x ->> 'selesai')::timestamptz, (x ->> 'batas')::timestamptz,
              v_status, coalesce(x -> 'urutan', '[]'), now(), now(), true)
      returning * into h;
    end if;

    -- jawaban; nilai essay yang sudah diisi guru tetap selama jawabannya tidak berubah
    insert into jawaban (hasil_id, soal_id, jawaban, ragu)
    select distinct on ((a ->> 's')::bigint) h.id, (a ->> 's')::bigint, a -> 'j', coalesce((a ->> 'r')::boolean, false)
      from jsonb_array_elements(coalesce(x -> 'jawaban', '[]')) a
     where (a ->> 's') ~ '^\d+$'
       and exists (select 1 from jsonb_array_elements(h.urutan) e where e ->> 's' = a ->> 's')
    on conflict (hasil_id, soal_id) do update
       set skor = case when jawaban.jawaban is distinct from excluded.jawaban then null else jawaban.skor end,
           jawaban = excluded.jawaban, ragu = excluded.ragu;

    if v_status = 'selesai' then perform _nilai_hasil(h.id); end if;
    v_diterima := v_diterima + 1;
  end loop;

  return json_build_object('ok', true, 'diterima', v_diterima, 'ditolak', v_tolak, 'sekarang', now());
end $$;

revoke all on function server_ujian_jadwal(date, date), server_ujian_paket(bigint[], text),
  server_ujian_lepas(bigint[]), server_ujian_kirim(jsonb) from public, anon;
grant execute on function server_ujian_jadwal(date, date), server_ujian_paket(bigint[], text),
  server_ujian_lepas(bigint[]), server_ujian_kirim(jsonb) to authenticated;
