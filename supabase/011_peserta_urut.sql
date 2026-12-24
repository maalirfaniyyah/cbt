-- 011: Nomor kursi / urutan duduk peserta di dalam ruang+sesi (Amed, 2026-12-24).
-- Diisi otomatis oleh Atur Ruang/Sesi (termasuk "Acak antar kelas").
alter table peserta add column if not exists urut int;
