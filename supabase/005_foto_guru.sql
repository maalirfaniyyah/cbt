-- 005: Foto guru
-- Foto disimpan di Storage bucket privat "foto-guru" dengan path <guru_id>/<waktu>.jpg,
-- kolom guru.foto menyimpan path tersebut.
-- Operator boleh mengunggah/menghapus foto semua guru; guru hanya foto miliknya sendiri.

alter table guru add column foto text;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('foto-guru', 'foto-guru', false, 524288, array['image/jpeg', 'image/png', 'image/webp']);

create policy foto_guru_baca on storage.objects for select to authenticated
  using (bucket_id = 'foto-guru' and public.peran_saya() in ('operator', 'guru'));

create policy foto_guru_operator on storage.objects for all to authenticated
  using (bucket_id = 'foto-guru' and public.peran_saya() = 'operator')
  with check (bucket_id = 'foto-guru' and public.peran_saya() = 'operator');

create policy foto_guru_sendiri on storage.objects for all to authenticated
  using (bucket_id = 'foto-guru' and public.peran_saya() = 'guru'
         and (storage.foldername(name))[1] = public.guru_saya()::text)
  with check (bucket_id = 'foto-guru' and public.peran_saya() = 'guru'
              and (storage.foldername(name))[1] = public.guru_saya()::text);

-- Guru tidak boleh mengubah tabel guru langsung; ganti foto lewat fungsi ini
-- (hanya kolom foto miliknya sendiri, dan path harus di foldernya sendiri).
create or replace function set_foto_saya(p_path text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if peran_saya() is distinct from 'guru' or guru_saya() is null then
    raise exception 'Hanya akun guru yang bisa mengganti foto sendiri.';
  end if;
  if p_path is not null and p_path not like guru_saya()::text || '/%' then
    raise exception 'Lokasi foto tidak valid.';
  end if;
  update guru set foto = p_path where id = guru_saya();
end $$;

revoke execute on function set_foto_saya(text) from public, anon;
grant execute on function set_foto_saya(text) to authenticated;
