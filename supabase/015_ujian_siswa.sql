-- 015: Ujian siswa online
--   Keputusan Amed (2026-12-28):
--   - siswa mengerjakan ujian di website (nanti Server Ujian memakai halaman yang sama)
--   - login = NISN + password kartu (siswa.password_ujian), TANPA akun Supabase Auth
--   - satu perangkat: selama ujian berjalan akun terkunci di perangkat itu;
--     pengawas/operator me-reset login di Status Siswa (jawaban tetap tersimpan)
--   - nilai TIDAK pernah ditampilkan ke siswa
--
--   Siswa hanya bisa memanggil fungsi siswa_* (security definer). Tabel tetap
--   tertutup untuk anon. Kunci jawaban tidak pernah dikirim ke perangkat siswa;
--   penilaian dihitung di database.
--
--   Waktu ujian:
--   - jadwal operator: mulai = jam mulai SESI siswa + alokasi (jam ke-, jeda);
--     selesai = mulai + durasi (siswa yang terlambat waktunya berkurang)
--   - jadwal guru (ulangan harian): boleh mulai kapan saja di tanggal itu (pakai
--     token dari guru), durasi dihitung sejak siswa mulai

-- ---------- Tabel ----------------------------------------------------------
alter table hasil_ujian
  add column if not exists perangkat  text,                          -- perangkat yang mengerjakan (null = di-reset)
  add column if not exists batas      timestamptz,                   -- batas akhir mengerjakan
  add column if not exists urutan     jsonb not null default '[]',   -- [{"s":soal_id,"o":[urutan kode opsi]|null}]
  add column if not exists diperbarui timestamptz;                   -- terakhir menyimpan jawaban

create index if not exists hasil_ujian_siswa on hasil_ujian (siswa_id);

-- sesi login siswa (token disimpan dalam bentuk hash)
create table if not exists siswa_sesi (
  token_hash text primary key,
  siswa_id   bigint not null references siswa (id) on delete cascade,
  perangkat  text not null,
  dibuat     timestamptz not null default now(),
  terakhir   timestamptz not null default now()
);
create index if not exists siswa_sesi_siswa on siswa_sesi (siswa_id);

-- pembatas tebak password (10 kali salah dalam 15 menit)
create table if not exists siswa_login_gagal (
  id    bigint generated always as identity primary key,
  nisn  text not null,
  waktu timestamptz not null default now()
);
create index if not exists siswa_login_gagal_nisn on siswa_login_gagal (nisn, waktu);

alter table siswa_sesi enable row level security;
alter table siswa_login_gagal enable row level security;
revoke all on siswa_sesi, siswa_login_gagal from anon, authenticated;

-- ---------- Fungsi bantu (internal, tidak bisa dipanggil dari website) ------
create or replace function _gagal(p_pesan text, p_relogin boolean default false) returns json
language sql immutable as $$
  select json_build_object('ok', false, 'pesan', p_pesan, 'relogin', p_relogin)
$$;

create or replace function _hash_token(p_token text) returns text
language sql immutable as $$
  select encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex')
$$;

-- sesi login siswa yang masih berlaku (null bila tidak ada / kedaluwarsa 12 jam)
create or replace function _siswa_sesi(p_token text) returns siswa_sesi
language plpgsql security definer set search_path = public as $$
declare
  r siswa_sesi;
begin
  select * into r from siswa_sesi where token_hash = _hash_token(p_token);
  if not found or r.terakhir < now() - interval '12 hours' then
    return null;
  end if;
  if r.terakhir < now() - interval '1 minute' then
    update siswa_sesi set terakhir = now() where token_hash = r.token_hash;
  end if;
  return r;
end $$;

-- jendela waktu ujian untuk seorang siswa
create or replace function _waktu_ujian(p_ujian_id bigint, p_siswa_id bigint,
  out mulai timestamptz, out akhir timestamptz, out harian boolean)
language plpgsql stable security definer set search_path = public as $$
declare
  u ujian;
  v_jam time;
  v_off int;
begin
  select * into u from ujian where id = p_ujian_id;
  if not found then return; end if;
  if u.dibuat_guru_id is not null then
    harian := true;
    mulai := u.tanggal::timestamp at time zone 'Asia/Jakarta';
    akhir := (u.tanggal + 1)::timestamp at time zone 'Asia/Jakarta';
    return;
  end if;
  harian := false;
  if u.jam_mulai is not null then
    mulai := (u.tanggal + u.jam_mulai) at time zone 'Asia/Jakarta';
  else
    select se.jam_mulai into v_jam
      from peserta p join sesi se on se.id = p.sesi_id
     where p.periode_id = u.periode_id and p.siswa_id = p_siswa_id;
    if v_jam is null then return; end if;            -- belum diatur ruang/sesi
    -- sama dengan Alokasi Waktu: jeda jam-jam sampai jam ini + durasi terlama jam-jam sebelumnya
    with g as (
      select coalesce(jam_ke, 1) k, max(durasi_menit) dur, max(jeda_menit) jd
        from ujian
       where periode_id = u.periode_id and tanggal = u.tanggal and aktif
       group by 1
    )
    select coalesce(sum(jd) filter (where k <= coalesce(u.jam_ke, 1)), 0)
         + coalesce(sum(dur) filter (where k < coalesce(u.jam_ke, 1)), 0)
      into v_off from g;
    mulai := (u.tanggal + v_jam + make_interval(mins => v_off)) at time zone 'Asia/Jakarta';
  end if;
  akhir := mulai + make_interval(mins => u.durasi_menit);
end $$;

-- normalisasi jawaban isian: huruf kecil, spasi rapi, tanpa harakat/tatwil,
-- alif hamzah → alif, ta marbuthah → ha, alif maqshurah → ya
create or replace function _norm_isian(p text) returns text
language sql immutable as $$
  select translate(
           lower(regexp_replace(regexp_replace(trim(coalesce(p, '')), '[\u064B-\u0652\u0670\u0640]', '', 'g'), '\s+', ' ', 'g')),
           'أإآٱةى', 'اااايه')
$$;

-- array teks dari jsonb (string tunggal → array satu isi)
create or replace function _arr_teks(p jsonb) returns text[]
language sql immutable as $$
  select case jsonb_typeof(p)
           when 'array'  then (select coalesce(array_agg(distinct v order by v), '{}') from jsonb_array_elements_text(p) v)
           when 'string' then array[p #>> '{}']
           else '{}'::text[] end
$$;

-- skor satu soal: 0..1 (essay = null, dinilai guru)
create or replace function _skor_soal(p_tipe text, p_kunci jsonb, p_jaw jsonb) returns numeric
language plpgsql immutable as $$
declare
  n int;
  c int;
begin
  if p_tipe = 'essay' then return null; end if;
  if p_jaw is null or jsonb_typeof(p_jaw) = 'null' or p_kunci is null or jsonb_typeof(p_kunci) = 'null' then
    return 0;
  end if;
  if p_tipe in ('pg', 'pg_kompleks') then
    return case when _arr_teks(p_jaw) = _arr_teks(p_kunci) and cardinality(_arr_teks(p_jaw)) > 0 then 1 else 0 end;
  elsif p_tipe = 'isian' then
    if jsonb_typeof(p_jaw) <> 'string' or _norm_isian(p_jaw #>> '{}') = '' then return 0; end if;
    return case when exists (select 1 from unnest(_arr_teks(p_kunci)) k
                              where _norm_isian(k) = _norm_isian(p_jaw #>> '{}')) then 1 else 0 end;
  elsif p_tipe = 'benar_salah' and jsonb_typeof(p_kunci) = 'string' then
    return case when jsonb_typeof(p_jaw) = 'string' and p_jaw #>> '{}' = p_kunci #>> '{}' then 1 else 0 end;
  elsif p_tipe in ('menjodohkan', 'benar_salah') then
    -- berpasangan {kiri: kanan} (atau B/S lama per pernyataan): nilai sebagian
    if jsonb_typeof(p_kunci) <> 'object' or jsonb_typeof(p_jaw) <> 'object' then return 0; end if;
    select count(*), count(*) filter (where p_jaw ->> k.key = k.value #>> '{}')
      into n, c from jsonb_each(p_kunci) k;
    return case when n = 0 then 0 else round(c::numeric / n, 4) end;
  end if;
  return 0;
end $$;

-- hitung skor tiap jawaban + nilai (komposisi bobot % per tipe, seperti Garuda)
create or replace function _nilai_hasil(p_hasil_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare
  h hasil_ujian;
  v_komp jsonb;
  v_bobot numeric;
  v_nilai numeric;
  v_rata numeric;
  v_essay boolean;
begin
  select * into h from hasil_ujian where id = p_hasil_id;
  if not found then return; end if;
  select b.komposisi into v_komp
    from ujian u join bank_soal b on b.id = u.bank_soal_id where u.id = h.ujian_id;

  update jawaban j set skor = _skor_soal(s.tipe::text, s.kunci, j.jawaban)
    from soal s where s.id = j.soal_id and j.hasil_id = p_hasil_id and s.tipe <> 'essay';

  -- per tipe: jumlah soal (n) & jumlah skor (sk); nilai = Σ sk/n × bobot%
  with t as (
    select s.tipe::text as tipe, count(*) as n, coalesce(sum(j.skor), 0) as sk
      from jsonb_array_elements(h.urutan) e
      join soal s on s.id = (e ->> 's')::bigint
      left join jawaban j on j.hasil_id = p_hasil_id and j.soal_id = s.id
     where s.tipe <> 'essay'
     group by 1
  )
  select coalesce(sum(coalesce((v_komp -> tipe ->> 'bobot')::numeric, 0)), 0),
         sum(sk / n * coalesce((v_komp -> tipe ->> 'bobot')::numeric, 0)),
         case when sum(n) > 0 then sum(sk) / sum(n) * 100 end
    into v_bobot, v_nilai, v_rata
    from t;
  if v_bobot <= 0 then v_nilai := v_rata; end if;   -- tanpa komposisi: semua soal sama nilainya

  select exists (select 1 from jsonb_array_elements(h.urutan) e
                   join soal s on s.id = (e ->> 's')::bigint where s.tipe = 'essay') into v_essay;

  update hasil_ujian
     set nilai_otomatis = round(coalesce(v_nilai, 0), 2),
         nilai_akhir    = case when v_essay then null else round(coalesce(v_nilai, 0), 2) end
   where id = p_hasil_id;
end $$;

create or replace function _selesaikan(p_hasil_id bigint, p_waktu timestamptz) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _nilai_hasil(p_hasil_id);
  update hasil_ujian set status = 'selesai', selesai = p_waktu
   where id = p_hasil_id and status <> 'selesai';
end $$;

-- tutup ujian yang waktunya sudah habis (lewat 2 menit) tapi belum diklik Selesai
create or replace function _tutup_kadaluarsa(p_ujian_id bigint, p_siswa_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_id bigint;
  v_batas timestamptz;
begin
  for v_id, v_batas in
    select id, batas from hasil_ujian
     where status = 'mengerjakan' and batas < now() - interval '2 minutes'
       and (p_ujian_id is null or ujian_id = p_ujian_id)
       and (p_siswa_id is null or siswa_id = p_siswa_id)
  loop
    perform _selesaikan(v_id, v_batas);
  end loop;
end $$;

-- operator / guru pemilik jadwal atau bank soal / guru pengawas di ruang+sesi siswa itu
create or replace function _boleh_awasi(p_ujian_id bigint, p_siswa_id bigint) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare
  u ujian;
  v_guru bigint := guru_saya();
begin
  if peran_saya() = 'operator' then return true; end if;
  if peran_saya() is distinct from 'guru' or v_guru is null then return false; end if;
  select * into u from ujian where id = p_ujian_id;
  if not found then return false; end if;
  if u.dibuat_guru_id = v_guru
     or exists (select 1 from bank_soal b where b.id = u.bank_soal_id and b.guru_id = v_guru) then
    return true;
  end if;
  return exists (
    select 1 from pengawas_ruang pr
      left join peserta p on p.periode_id = pr.periode_id and p.siswa_id = p_siswa_id
     where pr.periode_id = u.periode_id and pr.tanggal = u.tanggal and pr.guru_id = v_guru
       and (p_siswa_id is null or (p.ruang_id = pr.ruang_id and p.sesi_id = pr.sesi_id)));
end $$;

-- ---------- Fungsi untuk siswa (website, tanpa login Supabase) --------------
create or replace function siswa_login(p_nisn text, p_password text, p_perangkat text) returns json
language plpgsql security definer set search_path = public as $$
declare
  v siswa;
  v_token text;
begin
  p_nisn := trim(coalesce(p_nisn, ''));
  if p_nisn = '' or coalesce(p_password, '') = '' then
    return _gagal('NISN dan password wajib diisi.');
  end if;
  if length(coalesce(p_perangkat, '')) not between 8 and 100 then
    return _gagal('Perangkat tidak dikenali. Muat ulang halaman lalu coba lagi.');
  end if;
  delete from siswa_login_gagal where waktu < now() - interval '1 day';
  if (select count(*) from siswa_login_gagal
       where nisn = p_nisn and waktu > now() - interval '15 minutes') >= 10 then
    return _gagal('Terlalu banyak percobaan yang salah. Tunggu 15 menit atau hubungi pengawas.');
  end if;

  select * into v from siswa where nisn = p_nisn and aktif;
  if not found or v.password_ujian is distinct from trim(p_password) then
    insert into siswa_login_gagal (nisn) values (p_nisn);
    return _gagal('NISN atau password salah.');
  end if;

  if exists (select 1 from hasil_ujian h
              where h.siswa_id = v.id and h.status = 'mengerjakan' and h.batas > now()
                and h.perangkat is not null and h.perangkat <> p_perangkat) then
    return _gagal('Akun ini sedang dipakai ujian di perangkat lain. Minta pengawas untuk me-reset login Anda.');
  end if;

  delete from siswa_sesi where siswa_id = v.id;                  -- satu sesi login per siswa
  delete from siswa_login_gagal where nisn = p_nisn;
  v_token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  insert into siswa_sesi (token_hash, siswa_id, perangkat) values (_hash_token(v_token), v.id, p_perangkat);

  return json_build_object('ok', true, 'token', v_token, 'nama', v.nama, 'nisn', v.nisn,
                           'kelas', (select nama from kelas where id = v.kelas_id));
end $$;

create or replace function siswa_logout(p_token text) returns json
language plpgsql security definer set search_path = public as $$
begin
  delete from siswa_sesi where token_hash = _hash_token(p_token);
  return json_build_object('ok', true);
end $$;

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
             and u.aktif and u.tanggal = v_hari and v.kelas_id = any (u.kelas_ids)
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
    if h.perangkat is null then                       -- sesudah di-reset: wajib token lagi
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

    -- urutan soal & pilihan per siswa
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

    if v_ada then                                     -- baris lama berstatus 'belum'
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

-- simpan jawaban (bisa beberapa sekaligus): p_data = [{"s":soal_id,"j":jawaban,"r":ragu}]
create or replace function siswa_jawab(p_token text, p_hasil_id bigint, p_data jsonb) returns json
language plpgsql security definer set search_path = public as $$
declare
  r siswa_sesi;
  h hasil_ujian;
begin
  r := _siswa_sesi(p_token);
  if r.siswa_id is null then return _gagal('Sesi login berakhir. Silakan login lagi.', true); end if;
  select * into h from hasil_ujian where id = p_hasil_id and siswa_id = r.siswa_id;
  if not found then return _gagal('Data ujian tidak ditemukan.'); end if;
  if h.status = 'selesai' then
    return json_build_object('ok', false, 'selesai', true, 'pesan', 'Ujian ini sudah selesai.');
  end if;
  if h.perangkat is distinct from r.perangkat then
    return _gagal('Login Anda sudah di-reset. Silakan login lagi.', true);
  end if;
  if now() > h.batas + interval '2 minutes' then
    perform _selesaikan(h.id, h.batas);
    return json_build_object('ok', false, 'selesai', true, 'pesan', 'Waktu ujian sudah habis.');
  end if;
  if jsonb_typeof(p_data) is distinct from 'array' or jsonb_array_length(p_data) > 300
     or length(p_data::text) > 500000 then
    return _gagal('Data jawaban tidak valid.');
  end if;

  insert into jawaban (hasil_id, soal_id, jawaban, ragu)
  select distinct on (x.val ->> 's')
         h.id, (x.val ->> 's')::bigint, x.val -> 'j', coalesce((x.val ->> 'r')::boolean, false)
    from jsonb_array_elements(p_data) with ordinality x(val, idx)
   where (x.val ->> 's') ~ '^\d+$'
     and length(coalesce((x.val -> 'j')::text, '')) <= 20000
     and exists (select 1 from jsonb_array_elements(h.urutan) e where e ->> 's' = x.val ->> 's')
   order by x.val ->> 's', x.idx desc
  on conflict (hasil_id, soal_id) do update set jawaban = excluded.jawaban, ragu = excluded.ragu;

  update hasil_ujian set diperbarui = now() where id = h.id;
  return json_build_object('ok', true, 'batas', h.batas, 'sekarang', now());
end $$;

create or replace function siswa_selesai(p_token text, p_hasil_id bigint) returns json
language plpgsql security definer set search_path = public as $$
declare
  r siswa_sesi;
  h hasil_ujian;
begin
  r := _siswa_sesi(p_token);
  if r.siswa_id is null then return _gagal('Sesi login berakhir. Silakan login lagi.', true); end if;
  select * into h from hasil_ujian where id = p_hasil_id and siswa_id = r.siswa_id for update;
  if not found then return _gagal('Data ujian tidak ditemukan.'); end if;
  if h.status = 'selesai' then return json_build_object('ok', true); end if;
  if h.perangkat is distinct from r.perangkat then
    return _gagal('Login Anda sudah di-reset. Silakan login lagi.', true);
  end if;
  perform _selesaikan(h.id, least(now(), h.batas));
  return json_build_object('ok', true);
end $$;

-- ---------- Fungsi Status Siswa (operator & guru) --------------------------
create or replace function status_ujian(p_ujian_id bigint) returns json
language plpgsql security definer set search_path = public as $$
declare
  u ujian;
  v_semua boolean;
begin
  select * into u from ujian where id = p_ujian_id;
  if not found then raise exception 'Jadwal tidak ditemukan.'; end if;
  if not _boleh_awasi(u.id, null) then raise exception 'Anda tidak punya akses ke jadwal ini.'; end if;
  v_semua := peran_saya() = 'operator'
             or u.dibuat_guru_id = guru_saya()
             or exists (select 1 from bank_soal b where b.id = u.bank_soal_id and b.guru_id = guru_saya());
  perform _tutup_kadaluarsa(u.id, null);

  return json_build_object('sekarang', now(), 'siswa', coalesce((
    select json_agg(t order by t.ruang_kode nulls last, t.sesi_mulai nulls last, t.urut nulls last, t.nama)
      from (
        select s.id as siswa_id, s.nama, s.nisn, k.nama as kelas,
               p.ruang_id, ru.kode as ruang_kode, ru.nama as ruang, p.sesi_id, se.nama as sesi, se.jam_mulai as sesi_mulai, p.urut,
               coalesce(h.status::text, 'belum') as status, h.mulai, h.selesai, h.batas, h.diperbarui,
               h.perangkat is not null as terkunci,
               (select count(*) from jawaban j
                 where j.hasil_id = h.id and j.jawaban is not null
                   and j.jawaban not in ('null'::jsonb, '""'::jsonb, '[]'::jsonb, '{}'::jsonb)) as terjawab,
               case when h.id is null then null else jsonb_array_length(h.urutan) end as total,
               exists (select 1 from siswa_sesi ss
                        where ss.siswa_id = s.id and ss.terakhir > now() - interval '12 hours') as login
          from siswa s
          left join kelas k on k.id = s.kelas_id
          left join peserta p on p.siswa_id = s.id and p.periode_id = u.periode_id
          left join ruang ru on ru.id = p.ruang_id
          left join sesi se on se.id = p.sesi_id
          left join hasil_ujian h on h.ujian_id = u.id and h.siswa_id = s.id
         where s.aktif and s.kelas_id = any (u.kelas_ids)
           and (v_semua or exists (
                 select 1 from pengawas_ruang pr
                  where pr.periode_id = u.periode_id and pr.tanggal = u.tanggal and pr.guru_id = guru_saya()
                    and pr.ruang_id = p.ruang_id and pr.sesi_id = p.sesi_id))
      ) t), '[]'::json));
end $$;

-- reset login: lepas kunci perangkat + keluarkan sesi login (jawaban tetap)
create or replace function reset_login_siswa(p_ujian_id bigint, p_siswa_id bigint) returns json
language plpgsql security definer set search_path = public as $$
begin
  if not _boleh_awasi(p_ujian_id, p_siswa_id) then raise exception 'Anda tidak punya akses ke siswa ini.'; end if;
  update hasil_ujian set perangkat = null
   where ujian_id = p_ujian_id and siswa_id = p_siswa_id and status = 'mengerjakan';
  delete from siswa_sesi where siswa_id = p_siswa_id;
  return json_build_object('ok', true);
end $$;

-- selesaikan paksa (mis. siswa lupa klik Selesai)
create or replace function paksa_selesai(p_ujian_id bigint, p_siswa_id bigint) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_id bigint;
begin
  if not _boleh_awasi(p_ujian_id, p_siswa_id) then raise exception 'Anda tidak punya akses ke siswa ini.'; end if;
  select id into v_id from hasil_ujian
   where ujian_id = p_ujian_id and siswa_id = p_siswa_id and status = 'mengerjakan';
  if v_id is not null then perform _selesaikan(v_id, now()); end if;
  return json_build_object('ok', true);
end $$;

-- ---------- Hak akses fungsi -------------------------------------------------
revoke all on function
  _gagal(text, boolean), _hash_token(text), _siswa_sesi(text), _waktu_ujian(bigint, bigint),
  _norm_isian(text), _arr_teks(jsonb), _skor_soal(text, jsonb, jsonb), _nilai_hasil(bigint),
  _selesaikan(bigint, timestamptz), _tutup_kadaluarsa(bigint, bigint), _boleh_awasi(bigint, bigint)
  from public, anon, authenticated;

revoke all on function
  siswa_login(text, text, text), siswa_logout(text), siswa_daftar_ujian(text),
  siswa_mulai(text, bigint, text), siswa_jawab(text, bigint, jsonb), siswa_selesai(text, bigint),
  status_ujian(bigint), reset_login_siswa(bigint, bigint), paksa_selesai(bigint, bigint)
  from public;
grant execute on function
  siswa_login(text, text, text), siswa_logout(text), siswa_daftar_ujian(text),
  siswa_mulai(text, bigint, text), siswa_jawab(text, bigint, jsonb), siswa_selesai(text, bigint)
  to anon, authenticated;
revoke all on function status_ujian(bigint), reset_login_siswa(bigint, bigint), paksa_selesai(bigint, bigint) from anon;
grant execute on function status_ujian(bigint), reset_login_siswa(bigint, bigint), paksa_selesai(bigint, bigint) to authenticated;
