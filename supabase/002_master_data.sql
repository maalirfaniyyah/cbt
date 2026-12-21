-- =====================================================================
-- A-CBT — Pembaruan 002: Data Umum
-- Dijalankan setelah schema.sql. Tidak menghapus / mengubah data yang ada.
--   1. Tabel baru  : ekstrakurikuler
--   2. Kolom baru  : kelas.wali_guru_id (wali kelas)
--   3. Fungsi baru : aktifkan_periode(tahun, semester)
-- =====================================================================

-- 1. Ekstrakurikuler ------------------------------------------------------
create table ekstrakurikuler (
  id    bigint generated always as identity primary key,
  kode  text not null unique,
  nama  text not null
);

alter table ekstrakurikuler enable row level security;

create policy operator_penuh on ekstrakurikuler for all to authenticated
  using (peran_saya() = 'operator') with check (peran_saya() = 'operator');

create policy guru_baca on ekstrakurikuler for select to authenticated
  using (peran_saya() = 'guru');

revoke all on ekstrakurikuler from anon;
grant select, insert, update, delete on ekstrakurikuler to authenticated;

-- 2. Wali kelas -------------------------------------------------------------
-- Bila guru dihapus, kelasnya tetap ada dan wali kelas menjadi kosong.
alter table kelas
  add column wali_guru_id bigint references guru (id) on delete set null;

-- 3. Aktifkan periode -------------------------------------------------------
-- Menonaktifkan periode lama lalu mengaktifkan (tahun, semester) dalam satu
-- transaksi, supaya tidak pernah ada dua periode aktif. Hanya untuk operator.
create or replace function aktifkan_periode(p_tahun text, p_semester smallint)
returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  if peran_saya() is distinct from 'operator' then
    raise exception 'Hanya operator yang dapat mengubah periode aktif'
      using errcode = '42501';
  end if;

  update periode set aktif = false
   where aktif and not (tahun = p_tahun and semester = p_semester);

  insert into periode (tahun, semester, aktif)
  values (p_tahun, p_semester, true)
  on conflict (tahun, semester) do update set aktif = true;
end;
$$;

revoke all on function aktifkan_periode(text, smallint) from public, anon;
grant execute on function aktifkan_periode(text, smallint) to authenticated;
