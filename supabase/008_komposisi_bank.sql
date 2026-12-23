-- 008: Komposisi bank soal (seperti Garuda)
--   komposisi = target jumlah soal + bobot nilai (%) per tipe, contoh:
--   {"pg":{"jml":30,"bobot":60},"pg_kompleks":{"jml":5,"bobot":10},
--    "menjodohkan":{"jml":0,"bobot":0},"isian":{"jml":5,"bobot":10},"essay":{"jml":2,"bobot":20}}
--   Total bobot = 100. Nilai = jumlah dari (skor tipe / skor maks tipe x bobot tipe).
--   soal.bobot sekarang hanya dipakai essay (skor maksimal per soal essay).
--
-- Soal menjodohkan: opsi = {"kiri":[{"kode":"1","teks":".."}], "kanan":[{"kode":"A","teks":".."}]}
--                   kunci = {"1":"A","2":"C"}   (kanan boleh lebih banyak = pengecoh)

alter table bank_soal
  add column komposisi jsonb not null default '{}'::jsonb;
