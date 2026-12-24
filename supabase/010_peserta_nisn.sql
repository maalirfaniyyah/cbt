-- 010: Nomor peserta ujian = NISN siswa (keputusan Amed, 2026-12-24).
-- Kolom peserta.nomor_peserta tidak dipakai lagi: nomor diambil langsung
-- dari siswa.nisn, jadi tidak perlu "generate" dan tidak bisa beda.
alter table peserta drop column if exists nomor_peserta;

-- Siswa keluar/dihapus -> pembagian ruangnya ikut terhapus.
alter table peserta drop constraint if exists peserta_siswa_id_fkey;
alter table peserta add constraint peserta_siswa_id_fkey
  foreign key (siswa_id) references siswa (id) on delete cascade;
