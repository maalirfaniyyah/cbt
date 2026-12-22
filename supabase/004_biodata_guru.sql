-- =====================================================================
-- A-CBT — Pembaruan 004: Biodata guru (sesuai template impor Excel)
-- Menambah kolom baru di tabel guru. Tidak menghapus / mengubah data lama.
-- Login guru memakai NUPTK (atau NIP bila NUPTK kosong).
-- =====================================================================
alter table guru
  add column nuptk        text unique,
  add column jk           char(1) check (jk in ('L', 'P')),
  add column tempat_lahir text,
  add column tgl_lahir    date,
  add column pendidikan   text;
