-- =====================================================================
-- 024 — Catatan aktivitas guru & wali kelas (tampil di Dashboard operator)
-- Dicatat otomatis oleh trigger database, apa pun jalurnya (halaman web,
-- impor, dsb.), HANYA bila pelakunya akun guru (termasuk wali kelas).
-- Perubahan oleh operator, siswa, dan Server Ujian tidak dicatat.
--   * Siswa      : wali menambah / mengedit / menonaktifkan siswa
--   * Bank Soal  : membuat / mengubah / menghapus bank soal
--   * Soal       : menambah / mengedit / menghapus soal (digabung per bank)
--   * Jadwal     : membuat / mengubah / menghapus jadwal, mengganti token
--   * Pengawasan : reset login siswa, menyelesaikan paksa
--   * Nilai      : menilai essay, menghitung ulang nilai
--   * Akun       : guru mengganti password sendiri
-- Aksi sejenis oleh guru yang sama dalam 15 menit digabung jadi satu baris
-- (kolom jumlah + daftar item), agar catatan tetap ringkas.
-- Catatan > 1 tahun dihapus otomatis. Hanya operator yang bisa membaca.
-- =====================================================================

create table if not exists log_aktivitas (
  id       bigint generated always as identity primary key,
  awal     timestamptz not null default now(),
  waktu    timestamptz not null default now(),     -- aktivitas terakhir dalam gabungan
  user_id  uuid,
  nama     text,
  kategori text not null,
  aksi     text not null,
  objek    text,
  jumlah   int not null default 1,
  kunci    text not null,
  detail   jsonb not null default '[]'::jsonb      -- daftar item (maks 30)
);
create index if not exists log_aktivitas_waktu on log_aktivitas (waktu desc);
create index if not exists log_aktivitas_gabung on log_aktivitas (user_id, kunci, waktu desc);

alter table log_aktivitas enable row level security;
revoke all on log_aktivitas from anon, authenticated;
grant select on log_aktivitas to authenticated;
drop policy if exists operator_baca on log_aktivitas;
create policy operator_baca on log_aktivitas for select to authenticated
  using (peran_saya() = 'operator');

-- ---------------------------------------------------------------- pencatat
create or replace function _log(p_kategori text, p_aksi text, p_objek text, p_kunci text, p_item text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_id bigint;
begin
  if auth.uid() is null or coalesce(peran_saya()::text, '') <> 'guru' then return; end if;
  select id into v_id from log_aktivitas
   where user_id = auth.uid() and kunci = p_kunci and waktu > now() - interval '15 minutes'
   order by waktu desc limit 1;
  if v_id is not null then
    update log_aktivitas
       set jumlah = jumlah + 1, waktu = now(),
           detail = case when p_item is null or detail ? p_item or jsonb_array_length(detail) >= 30
                         then detail else detail || to_jsonb(p_item) end
     where id = v_id;
  else
    insert into log_aktivitas (user_id, nama, kategori, aksi, objek, kunci, detail)
    values (auth.uid(), (select nama from profil where id = auth.uid()), p_kategori, p_aksi, p_objek, p_kunci,
            case when p_item is null then '[]'::jsonb else jsonb_build_array(p_item) end);
    if random() < 0.02 then delete from log_aktivitas where waktu < now() - interval '1 year'; end if;
  end if;
end $$;
revoke all on function _log(text, text, text, text, text) from public, anon, authenticated;

create or replace function _label_bank(p_id bigint) returns text
language sql stable security definer set search_path = public as $$
  select trim(coalesce(b.kode, '') || ' ' || coalesce(b.nama, m.nama, ''))
    from bank_soal b left join mapel m on m.id = b.mapel_id where b.id = p_id
$$;

create or replace function _label_ujian(p_id bigint) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(_label_bank(u.bank_soal_id), 'Ujian') || ' (' || to_char(u.tanggal, 'DD-MM-YYYY') || ')'
    from ujian u where u.id = p_id
$$;

-- ---------------------------------------------------------------- siswa
create or replace function _trg_log_siswa() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_kelas text := (select nama from kelas where id = coalesce(new.kelas_id, old.kelas_id));
  v_ubah text[] := '{}';
begin
  if auth.uid() is null or coalesce(peran_saya()::text, '') <> 'guru' then return null; end if;
  if tg_op = 'INSERT' then
    perform _log('Siswa', 'Menambah siswa', v_kelas, 'siswa-tambah:' || new.kelas_id, new.nama);
  elsif tg_op = 'UPDATE' then
    if new.aktif is distinct from old.aktif then
      perform _log('Siswa', case when new.aktif then 'Mengaktifkan siswa' else 'Menonaktifkan siswa' end,
                   v_kelas, 'siswa-aktif-' || new.aktif || ':' || new.kelas_id, new.nama);
    end if;
    if new.nama is distinct from old.nama then v_ubah := v_ubah || ('nama ' || old.nama || ' → ' || new.nama); end if;
    if new.nisn is distinct from old.nisn then v_ubah := v_ubah || ('NISN ' || coalesce(old.nisn, '-') || ' → ' || coalesce(new.nisn, '-')); end if;
    if new.nis is distinct from old.nis then v_ubah := v_ubah || ('NIS ' || coalesce(old.nis, '-') || ' → ' || coalesce(new.nis, '-')); end if;
    if new.jk is distinct from old.jk then v_ubah := v_ubah || ('JK ' || coalesce(old.jk, '-') || ' → ' || coalesce(new.jk, '-')); end if;
    if cardinality(v_ubah) > 0 then
      perform _log('Siswa', 'Mengedit data siswa', v_kelas, 'siswa-edit:' || new.kelas_id,
                   new.nama || ': ' || array_to_string(v_ubah, ', '));
    end if;
  elsif tg_op = 'DELETE' then
    perform _log('Siswa', 'Menghapus siswa', v_kelas, 'siswa-hapus:' || old.kelas_id, old.nama);
  end if;
  return null;
end $$;

-- ---------------------------------------------------------------- bank soal
create or replace function _trg_log_bank() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_label text := trim(coalesce(coalesce(new.kode, old.kode), '') || ' ' || coalesce(coalesce(new.nama, old.nama), ''));
begin
  if auth.uid() is null or coalesce(peran_saya()::text, '') <> 'guru' then return null; end if;
  if tg_op = 'INSERT' then
    perform _log('Bank Soal', 'Membuat bank soal', v_label, 'bank-buat:' || new.id, null);
  elsif tg_op = 'UPDATE' then
    if new.status is distinct from old.status then
      perform _log('Bank Soal', 'Mengubah status bank soal', v_label, 'bank-status:' || new.id,
                   old.status::text || ' → ' || new.status::text);
    end if;
    if (to_jsonb(new) - array['status', 'diubah']) is distinct from (to_jsonb(old) - array['status', 'diubah']) then
      perform _log('Bank Soal', 'Mengubah pengaturan bank soal', v_label, 'bank-ubah:' || new.id, null);
    end if;
  else
    perform _log('Bank Soal', 'Menghapus bank soal', v_label, 'bank-hapus:' || old.id, null);
  end if;
  return null;
end $$;

-- ---------------------------------------------------------------- soal
create or replace function _trg_log_soal() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_bank bigint := coalesce(new.bank_soal_id, old.bank_soal_id);
  v_label text := _label_bank(v_bank);
  v_aksi text := case tg_op when 'INSERT' then 'Menambah soal' when 'UPDATE' then 'Mengedit soal' else 'Menghapus soal' end;
begin
  if auth.uid() is null or coalesce(peran_saya()::text, '') <> 'guru' then return null; end if;
  if v_label is null then return null; end if;           -- ikut terhapus bersama bank soalnya
  perform _log('Soal', v_aksi, v_label, 'soal-' || lower(tg_op) || ':' || v_bank,
               'No. ' || coalesce(new.nomor, old.nomor));
  return null;
end $$;

-- ---------------------------------------------------------------- jadwal & token
create or replace function _trg_log_ujian() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_id bigint := coalesce(new.id, old.id);
  v_label text;
  v_abaikan text[] := array['token', 'token_dibuat', 'lokal_server', 'lokal_diunduh'];
begin
  if auth.uid() is null or coalesce(peran_saya()::text, '') <> 'guru' then return null; end if;
  if tg_op = 'DELETE' then
    v_label := coalesce(_label_bank(old.bank_soal_id), 'Ujian') || ' (' || to_char(old.tanggal, 'DD-MM-YYYY') || ')';
    perform _log('Jadwal', 'Menghapus jadwal', v_label, 'jadwal-hapus:' || v_id, null);
    return null;
  end if;
  v_label := _label_ujian(v_id);
  if tg_op = 'INSERT' then
    perform _log('Jadwal', 'Membuat jadwal', v_label, 'jadwal-buat:' || v_id, null);
  else
    if new.token is distinct from old.token and new.token is not null then
      perform _log('Jadwal', 'Mengganti token', v_label, 'jadwal-token:' || v_id, null);
    end if;
    if (to_jsonb(new) - v_abaikan) is distinct from (to_jsonb(old) - v_abaikan) then
      perform _log('Jadwal', 'Mengubah jadwal', v_label, 'jadwal-ubah:' || v_id, null);
    end if;
  end if;
  return null;
end $$;

-- ---------------------------------------------------------------- pengawasan & nilai
create or replace function _trg_log_hasil() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_label text;
  v_siswa text;
begin
  if auth.uid() is null or coalesce(peran_saya()::text, '') <> 'guru' then return null; end if;
  v_label := _label_ujian(new.ujian_id);
  v_siswa := (select nama from siswa where id = new.siswa_id);
  if old.perangkat is not null and new.perangkat is null then
    perform _log('Pengawasan', 'Reset login siswa', v_label, 'hasil-reset:' || new.ujian_id, v_siswa);
  end if;
  if old.status::text = 'mengerjakan' and new.status::text = 'selesai' then
    perform _log('Pengawasan', 'Menyelesaikan paksa ujian siswa', v_label, 'hasil-paksa:' || new.ujian_id, v_siswa);
  elsif new.nilai_essay is distinct from old.nilai_essay then
    perform _log('Nilai', 'Menilai essay', v_label, 'hasil-essay:' || new.ujian_id, v_siswa);
  elsif new.nilai_akhir is distinct from old.nilai_akhir then
    perform _log('Nilai', 'Menghitung ulang nilai', v_label, 'hasil-hitung:' || new.ujian_id, v_siswa);
  end if;
  return null;
end $$;

-- ---------------------------------------------------------------- akun
create or replace function _trg_log_sandi() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.diganti_guru and new.user_id = auth.uid() then
    perform _log('Akun', 'Mengganti password sendiri', null, 'akun-sandi', null);
  end if;
  return null;
end $$;

drop trigger if exists log_aktivitas on siswa;
create trigger log_aktivitas after insert or update or delete on siswa
  for each row execute function _trg_log_siswa();
drop trigger if exists log_aktivitas on bank_soal;
create trigger log_aktivitas after insert or update or delete on bank_soal
  for each row execute function _trg_log_bank();
drop trigger if exists log_aktivitas on soal;
create trigger log_aktivitas after insert or update or delete on soal
  for each row execute function _trg_log_soal();
drop trigger if exists log_aktivitas on ujian;
create trigger log_aktivitas after insert or update or delete on ujian
  for each row execute function _trg_log_ujian();
drop trigger if exists log_aktivitas on hasil_ujian;
create trigger log_aktivitas after update on hasil_ujian
  for each row execute function _trg_log_hasil();
drop trigger if exists log_aktivitas on akun_sandi;
create trigger log_aktivitas after insert or update on akun_sandi
  for each row execute function _trg_log_sandi();

revoke all on function _label_bank(bigint), _label_ujian(bigint), _trg_log_siswa(), _trg_log_bank(),
  _trg_log_soal(), _trg_log_ujian(), _trg_log_hasil(), _trg_log_sandi() from public, anon, authenticated;
