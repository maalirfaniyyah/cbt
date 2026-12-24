-- 009: Bahasa bank soal (tampilan ujian, editor, template Excel)
--   id = Indonesia, en = English, ar = Arab (teks kanan-ke-kiri)
--   Diisi otomatis dari nama mapel saat membuat bank soal; bisa diganti di form.

alter table bank_soal
  add column bahasa text not null default 'id' check (bahasa in ('id', 'en', 'ar'));

-- bank soal yang sudah ada: tebak dari nama mapel
update bank_soal b
set bahasa = case
  when m.nama ilike '%inggris%' or m.nama ilike '%english%' then 'en'
  when m.nama ilike '%arab%' then 'ar'
  else 'id'
end
from mapel m
where m.id = b.mapel_id;
