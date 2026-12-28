-- 014: Profile Sekolah (kop dokumen cetak). Satu baris saja (id = 1).
-- Logo disimpan sebagai data URL kecil (dikecilkan di browser, maks ~60 KB)
-- supaya ikut terbawa ke Server Ujian offline tanpa Storage.
create table if not exists sekolah (
  id           smallint primary key default 1 check (id = 1),
  nama         text not null default '',
  kop_atas     text,        -- baris di atas nama, mis. "YAYASAN ..." / "KEMENTERIAN AGAMA ..."
  nsm          text,
  npsn         text,
  alamat       text,
  kota         text,        -- tempat tanda tangan, mis. "Sukabumi"
  telepon      text,
  email        text,
  website      text,
  kepala_nama  text,
  kepala_nip   text,
  logo         text check (logo is null or (logo like 'data:image/%' and length(logo) < 120000)),
  logo_kanan   text check (logo_kanan is null or (logo_kanan like 'data:image/%' and length(logo_kanan) < 120000)),
  diubah       timestamptz not null default now()
);

insert into sekolah (id, nama) values (1, 'MA Al-Irfaniyyah') on conflict (id) do nothing;

alter table sekolah enable row level security;
drop policy if exists operator_penuh on sekolah;
create policy operator_penuh on sekolah for all to authenticated
  using (peran_saya() = 'operator') with check (peran_saya() = 'operator');
drop policy if exists guru_baca on sekolah;
create policy guru_baca on sekolah for select to authenticated
  using (peran_saya() = 'guru');
revoke all on sekolah from anon;
grant select, insert, update, delete on sekolah to authenticated;
