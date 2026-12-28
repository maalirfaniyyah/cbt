-- 013: Alokasi Waktu, Pengawas, Token (Data Ujian tahap 2)

-- Alokasi Waktu: urutan mapel dalam sehari. Jadwal dengan jam_ke sama berjalan
-- bersamaan (kelas berbeda). Jam mulai tiap sesi = jam mulai sesi + durasi dan
-- jeda jam-jam sebelumnya. jeda_menit = istirahat SEBELUM jam ke ini.
alter table ujian
  add column if not exists jam_ke       smallint check (jam_ke between 1 and 12),
  add column if not exists jeda_menit   smallint not null default 0 check (jeda_menit between 0 and 240),
  -- Token: dibuat online, ikut terbawa ke Server Ujian
  add column if not exists token        text check (token ~ '^[A-Z0-9]{4,8}$'),
  add column if not exists token_dibuat timestamptz;

-- Pengawas per tanggal + ruang + sesi (apa pun mapelnya)
create table if not exists pengawas_ruang (
  id          bigint generated always as identity primary key,
  periode_id  bigint not null references periode (id),
  tanggal     date not null,
  ruang_id    bigint not null references ruang (id) on delete cascade,
  sesi_id     bigint not null references sesi (id) on delete cascade,
  guru_id     bigint not null references guru (id) on delete cascade,
  unique (periode_id, tanggal, ruang_id, sesi_id)
);

alter table pengawas_ruang enable row level security;
drop policy if exists operator_penuh on pengawas_ruang;
create policy operator_penuh on pengawas_ruang for all to authenticated
  using (peran_saya() = 'operator') with check (peran_saya() = 'operator');
drop policy if exists guru_baca on pengawas_ruang;
create policy guru_baca on pengawas_ruang for select to authenticated
  using (peran_saya() = 'guru');
revoke all on pengawas_ruang from anon;
grant select, insert, update, delete on pengawas_ruang to authenticated;
