-- =====================================================================
-- A-CBT — Pembaruan 003: Akun login guru
-- Satu data guru hanya boleh terhubung ke satu akun login.
-- Tidak menghapus / mengubah data yang ada.
-- =====================================================================
create unique index profil_guru_unik on profil (guru_id) where guru_id is not null;
