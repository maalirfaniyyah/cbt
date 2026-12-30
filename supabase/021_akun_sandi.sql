-- =====================================================================
-- 021 — Salinan password akun guru untuk diunduh operator
--   (keputusan Amed 2026-12-30: pilihan "a")
-- * Password yang dibuat OPERATOR (aktifkan akun / reset password) disimpan
--   TERENKRIPSI (AES-GCM) oleh Edge Function kelola-akun-guru. Kunci enkripsi
--   hanya ada di Edge Function (diturunkan dari kunci rahasia server), tidak
--   di database dan tidak di website.
-- * Tabel ini TIDAK bisa dibaca/diubah lewat website (tanpa policy, hak akses
--   dicabut). Hanya Edge Function (service role) yang memakainya.
-- * Bila guru mengganti password sendiri di menu Profile, salinannya dihapus
--   dan ditandai diganti_guru = true (operator tidak tahu password pilihan guru).
-- =====================================================================

create table if not exists akun_sandi (
  user_id      uuid primary key references auth.users (id) on delete cascade,
  sandi        text,                                   -- "v1:" + base64(iv || ciphertext); null bila diganti guru
  diganti_guru boolean not null default false,
  diubah       timestamptz not null default now()
);

alter table akun_sandi enable row level security;
-- sengaja tanpa policy: anon & authenticated tidak bisa membaca apa pun
revoke all on akun_sandi from anon, authenticated;

-- Dipanggil halaman Profile setelah guru berhasil mengganti password sendiri.
create or replace function sandi_diganti_sendiri() returns void
language sql security definer set search_path = public as $$
  insert into akun_sandi (user_id, sandi, diganti_guru, diubah)
  select auth.uid(), null, true, now()
   where auth.uid() is not null and peran_saya() = 'guru'
  on conflict (user_id) do update set sandi = null, diganti_guru = true, diubah = now();
$$;

revoke all on function sandi_diganti_sendiri() from public, anon;
grant execute on function sandi_diganti_sendiri() to authenticated;
