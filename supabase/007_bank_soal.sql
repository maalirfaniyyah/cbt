-- 007: Bank soal (lanjutan dari schema.sql)
--   - bank_soal: periode, nama, jumlah opsi PG, waktu diubah
--   - Storage bucket privat "soal" untuk gambar soal: <bank_soal_id>/<acak>.jpg
--   - Fungsi atur_nomor_soal: menyusun ulang nomor soal (hapus / pindah urutan)

alter table bank_soal
  add column periode_id   bigint references periode (id),
  add column nama         text,
  add column jumlah_opsi  smallint not null default 5 check (jumlah_opsi between 3 and 5);

update bank_soal set periode_id = (select id from periode where aktif) where periode_id is null;

create unique index bank_soal_kode_unik on bank_soal (periode_id, kode);

-- waktu "diubah" bank soal ikut diperbarui saat soalnya berubah
create or replace function sentuh_bank_soal() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update bank_soal set diubah = now()
  where id = coalesce(new.bank_soal_id, old.bank_soal_id);
  return null;
end $$;

create trigger soal_sentuh_bank
  after insert or update or delete on soal
  for each row execute function sentuh_bank_soal();

-- Gambar soal: hanya operator & guru pemilik bank soal
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('soal', 'soal', false, 1048576, array['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

create policy soal_operator on storage.objects for all to authenticated
  using (bucket_id = 'soal' and public.peran_saya() = 'operator')
  with check (bucket_id = 'soal' and public.peran_saya() = 'operator');

create policy soal_guru_pemilik on storage.objects for all to authenticated
  using (bucket_id = 'soal' and public.peran_saya() = 'guru' and exists (
    select 1 from public.bank_soal b
    where b.id::text = (storage.foldername(name))[1] and b.guru_id = public.guru_saya()))
  with check (bucket_id = 'soal' and public.peran_saya() = 'guru' and exists (
    select 1 from public.bank_soal b
    where b.id::text = (storage.foldername(name))[1] and b.guru_id = public.guru_saya()));

-- Susun ulang nomor soal sesuai urutan p_ids (1, 2, 3, ...).
-- security invoker: tetap tunduk pada RLS (guru hanya bank soal miliknya).
create or replace function atur_nomor_soal(p_bank bigint, p_ids bigint[]) returns void
language plpgsql security invoker set search_path = public as $$
begin
  -- geser sementara ke angka negatif agar tidak bentrok dengan unique (bank_soal_id, nomor)
  update soal set nomor = -nomor where bank_soal_id = p_bank;
  update soal s set nomor = x.urut
  from unnest(p_ids) with ordinality as x(id, urut)
  where s.id = x.id and s.bank_soal_id = p_bank;
  -- soal yang tidak disebut di p_ids ditaruh di belakang
  update soal s set nomor = sub.n
  from (
    select id, coalesce(array_length(p_ids, 1), 0) + row_number() over (order by -nomor) as n
    from soal where bank_soal_id = p_bank and nomor < 0
  ) sub
  where s.id = sub.id;
end $$;

revoke all on function atur_nomor_soal(bigint, bigint[]) from public, anon;
grant execute on function atur_nomor_soal(bigint, bigint[]) to authenticated;
