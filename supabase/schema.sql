-- =====================================================================
-- A-CBT MA Al-Irfaniyyah — Rancangan skema Supabase (DRAFT)
-- Status : BELUM DIJALANKAN. Tinjau dulu bersama Amed sebelum dieksekusi.
-- Pola   : Online (Supabase) untuk persiapan & rekap,
--          Offline (Server Ujian di laptop) untuk pelaksanaan.
-- Garuda CBT ~50 tabel  ->  di sini 17 tabel (E-Learning & Rapor dibuang).
-- =====================================================================

-- ---------- Akun & peran ----------------------------------------------
-- Login online hanya untuk operator & guru (Supabase Auth).
-- Siswa TIDAK punya akun online: login siswa hanya di Server Ujian lokal.
create type peran_akun as enum ('operator', 'guru');

create table profil (
  id          uuid primary key references auth.users (id) on delete cascade,
  peran       peran_akun not null,
  nama        text not null,
  guru_id     bigint,                       -- diisi bila peran = guru
  dibuat      timestamptz not null default now()
);

-- ---------- Data umum ---------------------------------------------------
-- Garuda: master_tp + master_smt  ->  satu tabel periode
create table periode (
  id          bigint generated always as identity primary key,
  tahun       text not null check (tahun ~ '^\d{4}/\d{4}$'),   -- 2026/2027
  semester    smallint not null check (semester in (1, 2)),  -- 1 ganjil, 2 genap
  aktif       boolean not null default false,
  unique (tahun, semester)
);
-- hanya satu periode aktif
create unique index periode_satu_aktif on periode (aktif) where aktif;

create table jurusan (
  id          bigint generated always as identity primary key,
  kode        text not null unique,
  nama        text not null
);

create table kelas (
  id          bigint generated always as identity primary key,
  nama        text not null unique,         -- X IPA 1
  tingkat     smallint not null,            -- 10 / 11 / 12
  jurusan_id  bigint references jurusan (id)
);

create table guru (
  id          bigint generated always as identity primary key,
  nip         text unique,
  nama        text not null,
  aktif       boolean not null default true
);
alter table profil add foreign key (guru_id) references guru (id);

create table siswa (
  id             bigint generated always as identity primary key,
  nisn           text unique,
  nis            text,
  nama           text not null,
  jk             char(1) check (jk in ('L', 'P')),
  kelas_id       bigint references kelas (id),
  password_ujian text not null,             -- dicetak di kartu ujian (seperti Garuda)
  aktif          boolean not null default true
);

create table mapel (
  id          bigint generated always as identity primary key,
  kode        text not null unique,
  nama        text not null,
  kelompok    text                          -- A / B / C (peminatan)
);

-- ---------- Persiapan ujian --------------------------------------------
create table jenis_ujian (
  id          bigint generated always as identity primary key,
  kode        text not null unique,         -- PTS, PAS, PAT, UM
  nama        text not null
);

create table ruang (
  id          bigint generated always as identity primary key,
  kode        text not null unique,
  nama        text not null                 -- Lab Komputer 1
);

create table sesi (
  id          bigint generated always as identity primary key,
  nama        text not null,                -- Sesi 1
  jam_mulai   time not null,
  jam_selesai time not null
);

-- Garuda: cbt_sesi_siswa + cbt_nomor_peserta  ->  satu tabel peserta
create table peserta (
  id             bigint generated always as identity primary key,
  periode_id     bigint not null references periode (id),
  siswa_id       bigint not null references siswa (id),
  ruang_id       bigint not null references ruang (id),
  sesi_id        bigint not null references sesi (id),
  nomor_peserta  text not null,             -- dibuat otomatis oleh aplikasi
  unique (periode_id, siswa_id),
  unique (periode_id, nomor_peserta)
);

-- ---------- Bank soal ----------------------------------------------------
create type status_bank as enum ('draft', 'siap');

create table bank_soal (
  id          bigint generated always as identity primary key,
  kode        text not null,
  mapel_id    bigint not null references mapel (id),
  guru_id     bigint not null references guru (id),
  tingkat     smallint not null,
  kelas_ids   bigint[] not null default '{}', -- kelas sasaran
  status      status_bank not null default 'draft',
  dibuat      timestamptz not null default now(),
  diubah      timestamptz not null default now()
);

create type tipe_soal as enum
  ('pg', 'pg_kompleks', 'benar_salah', 'menjodohkan', 'isian', 'essay');

create table soal (
  id            bigint generated always as identity primary key,
  bank_soal_id  bigint not null references bank_soal (id) on delete cascade,
  nomor         int not null,
  tipe          tipe_soal not null default 'pg',
  pertanyaan    text not null,               -- HTML (boleh berisi gambar)
  opsi          jsonb not null default '[]', -- [{"kode":"A","teks":"..."}]
  kunci         jsonb,                       -- RAHASIA: tidak pernah ke perangkat siswa
  bobot         numeric(6,2) not null default 1,
  unique (bank_soal_id, nomor)
);

-- Garuda: cbt_jadwal + cbt_alokasi + token  ->  satu tabel ujian
create table ujian (
  id              bigint generated always as identity primary key,
  periode_id      bigint not null references periode (id),
  jenis_ujian_id  bigint not null references jenis_ujian (id),
  bank_soal_id    bigint not null references bank_soal (id),
  tanggal         date not null,
  jam_mulai       time not null,
  durasi_menit    int not null check (durasi_menit > 0),
  acak_soal       boolean not null default true,
  acak_opsi       boolean not null default true,
  pakai_token     boolean not null default true,
  tampil_nilai    boolean not null default false
);

create table pengawas (
  id        bigint generated always as identity primary key,
  ujian_id  bigint not null references ujian (id) on delete cascade,
  ruang_id  bigint not null references ruang (id),
  sesi_id   bigint not null references sesi (id),
  guru_id   bigint not null references guru (id),
  unique (ujian_id, ruang_id, sesi_id)
);

-- ---------- Hasil (dikirim balik dari Server Ujian lokal) ---------------
create type status_hasil as enum ('belum', 'mengerjakan', 'selesai');

create table hasil_ujian (
  id            bigint generated always as identity primary key,
  ujian_id      bigint not null references ujian (id),
  siswa_id      bigint not null references siswa (id),
  mulai         timestamptz,
  selesai       timestamptz,
  status        status_hasil not null default 'belum',
  nilai_otomatis numeric(6,2),              -- PG dkk, dihitung server lokal
  nilai_essay   numeric(6,2),               -- dinilai guru secara online
  nilai_akhir   numeric(6,2),
  dikirim       timestamptz not null default now(),
  unique (ujian_id, siswa_id)
);

create table jawaban (
  hasil_id  bigint not null references hasil_ujian (id) on delete cascade,
  soal_id   bigint not null references soal (id),
  jawaban   jsonb,
  ragu      boolean not null default false,
  skor      numeric(6,2),
  primary key (hasil_id, soal_id)
);

-- =====================================================================
-- Keamanan (Row Level Security)
-- Operator : akses penuh.
-- Guru     : baca data umum; kelola bank soal & soal miliknya sendiri;
--            baca hasil ujian dari bank soal miliknya.
-- Anonim   : tidak bisa apa-apa.
-- =====================================================================
create or replace function peran_saya() returns peran_akun
language sql stable security definer set search_path = public as $$
  select peran from profil where id = auth.uid()
$$;

create or replace function guru_saya() returns bigint
language sql stable security definer set search_path = public as $$
  select guru_id from profil where id = auth.uid()
$$;

do $$
declare t text;
begin
  foreach t in array array[
    'profil','periode','jurusan','kelas','guru','siswa','mapel','jenis_ujian',
    'ruang','sesi','peserta','bank_soal','soal','ujian','pengawas',
    'hasil_ujian','jawaban'
  ] loop
    execute format('alter table %I enable row level security', t);
    execute format(
      'create policy operator_penuh on %I for all to authenticated
         using (peran_saya() = ''operator'') with check (peran_saya() = ''operator'')', t);
  end loop;

  -- guru boleh membaca data umum & jadwal
  foreach t in array array[
    'periode','jurusan','kelas','guru','mapel','jenis_ujian','ruang','sesi','ujian','pengawas'
  ] loop
    execute format(
      'create policy guru_baca on %I for select to authenticated
         using (peran_saya() = ''guru'')', t);
  end loop;
end $$;

create policy profil_sendiri on profil for select to authenticated
  using (id = auth.uid());

create policy guru_bank_sendiri on bank_soal for all to authenticated
  using (peran_saya() = 'guru' and guru_id = guru_saya())
  with check (peran_saya() = 'guru' and guru_id = guru_saya());

create policy guru_soal_sendiri on soal for all to authenticated
  using (peran_saya() = 'guru' and exists (
    select 1 from bank_soal b where b.id = soal.bank_soal_id and b.guru_id = guru_saya()))
  with check (peran_saya() = 'guru' and exists (
    select 1 from bank_soal b where b.id = soal.bank_soal_id and b.guru_id = guru_saya()));

create policy guru_hasil_mapelnya on hasil_ujian for select to authenticated
  using (peran_saya() = 'guru' and exists (
    select 1 from ujian u join bank_soal b on b.id = u.bank_soal_id
    where u.id = hasil_ujian.ujian_id and b.guru_id = guru_saya()));

create policy guru_jawaban_mapelnya on jawaban for select to authenticated
  using (peran_saya() = 'guru' and exists (
    select 1 from hasil_ujian h join ujian u on u.id = h.ujian_id
    join bank_soal b on b.id = u.bank_soal_id
    where h.id = jawaban.hasil_id and b.guru_id = guru_saya()));

-- ---------- Hak akses API ----------------------------------------------
-- Hanya pengguna yang login (operator/guru) yang diberi akses; isi baris
-- tetap disaring oleh policy RLS di atas. Pengunjung anonim tidak diberi apa-apa.
revoke all on all tables in schema public from anon;
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on function peran_saya(), guru_saya() to authenticated;

-- guru boleh mengisi nilai essay pada jawaban & hasil dari bank soalnya
create policy guru_nilai_essay on jawaban for update to authenticated
  using (peran_saya() = 'guru' and exists (
    select 1 from hasil_ujian h join ujian u on u.id = h.ujian_id
    join bank_soal b on b.id = u.bank_soal_id
    where h.id = jawaban.hasil_id and b.guru_id = guru_saya()));
