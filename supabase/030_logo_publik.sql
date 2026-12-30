-- 030: logo madrasah untuk halaman login (belum login / perangkat baru).
-- Hanya mengembalikan nama + logo kiri; data lain tabel sekolah tetap tertutup.
-- p_diubah = cap waktu logo yang sudah disimpan browser; kalau sama, logo tidak dikirim ulang.

create or replace function logo_publik(p_diubah timestamptz default null)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select case
    when s.id is null then jsonb_build_object('ada', false)
    when p_diubah is not null and p_diubah = s.diubah then
      jsonb_build_object('ada', true, 'sama', true, 'diubah', s.diubah)
    else
      jsonb_build_object('ada', true, 'sama', false, 'diubah', s.diubah, 'nama', s.nama, 'logo', s.logo)
  end
  from (select 1) x
  left join sekolah s on s.id = 1;
$$;

revoke all on function logo_publik(timestamptz) from public;
grant execute on function logo_publik(timestamptz) to anon, authenticated;
