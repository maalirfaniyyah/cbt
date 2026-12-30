-- =====================================================================
-- 023 — Wali kelas mengelola siswa kelasnya (menu guru "Siswa Kelas Saya")
-- Wali kelas = guru pada kelas.wali_guru_id (diatur operator di Kelas / Rombel).
-- Hak wali (hanya siswa di kelas yang ia walikan):
--   * melihat & mengedit nama, NISN, NIS, jenis kelamin
--   * menambah siswa baru ke kelasnya (password ujian dibuat otomatis)
--   * menonaktifkan / mengaktifkan siswa
-- TIDAK boleh: melihat/mengganti password ujian, memindah kelas, menghapus.
-- Tabel siswa tetap tertutup untuk guru; semua lewat fungsi di bawah.
-- =====================================================================

-- kelas yang diwalikan guru yang login (kosong untuk operator / bukan wali)
create or replace function wali_kelas_saya() returns json
language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object('id', k.id, 'nama', k.nama) order by k.tingkat, k.nama), '[]'::json)
    from kelas k
   where coalesce(peran_saya()::text, '') = 'guru' and guru_saya() is not null and k.wali_guru_id = guru_saya()
$$;

create or replace function _wali_dari(p_kelas_id bigint) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(peran_saya()::text, '') = 'guru' and guru_saya() is not null
     and exists (select 1 from kelas where id = p_kelas_id and wali_guru_id = guru_saya())
$$;

create or replace function _sandi_siswa() returns text
language sql volatile set search_path = public as $$
  -- 6 karakter tanpa huruf/angka yang mirip (sama dengan Data Siswa)
  select string_agg(substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789', 1 + get_byte(b, i) % 31, 1), '')
    from (select uuid_send(gen_random_uuid()) b) x, generate_series(0, 5) i
$$;

create or replace function wali_siswa_data() returns json
language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce(peran_saya()::text, '') <> 'guru' then
    raise exception 'Hanya untuk guru wali kelas' using errcode = '42501';
  end if;
  return json_build_object(
    'kelas', wali_kelas_saya(),
    'siswa', (select coalesce(json_agg(json_build_object(
                'id', s.id, 'nisn', s.nisn, 'nis', s.nis, 'nama', s.nama, 'jk', s.jk,
                'kelas_id', s.kelas_id, 'aktif', s.aktif) order by s.nama), '[]'::json)
                from siswa s join kelas k on k.id = s.kelas_id
               where k.wali_guru_id = guru_saya()));
end $$;

-- p_id null = tambah siswa baru ke p_kelas_id; selain itu ubah data siswa p_id
create or replace function wali_siswa_simpan(p_id bigint, p_kelas_id bigint, p_nama text,
                                             p_nisn text, p_nis text, p_jk text) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_nama text := regexp_replace(trim(coalesce(p_nama, '')), '\s+', ' ', 'g');
  v_nisn text := nullif(trim(coalesce(p_nisn, '')), '');
  v_nis  text := nullif(trim(coalesce(p_nis, '')), '');
  v_jk   text := upper(trim(coalesce(p_jk, '')));
  v_kelas bigint;
  v_id bigint;
  v_nisn_lama text;
begin
  if p_id is null then
    v_kelas := p_kelas_id;
  else
    select kelas_id, nisn into v_kelas, v_nisn_lama from siswa where id = p_id;
  end if;
  if v_kelas is null or not _wali_dari(v_kelas) then
    raise exception 'Anda bukan wali kelas siswa ini.' using errcode = '42501';
  end if;
  if length(v_nama) < 2 then raise exception 'Nama siswa wajib diisi.'; end if;
  if v_nisn is not null and v_nisn is distinct from v_nisn_lama and v_nisn !~ '^\d{10}$' then raise exception 'NISN harus 10 digit angka.'; end if;
  if v_jk not in ('L', 'P') then raise exception 'Jenis kelamin wajib dipilih.'; end if;
  begin
    if p_id is null then
      insert into siswa (nisn, nis, nama, jk, kelas_id, password_ujian, aktif)
      values (v_nisn, v_nis, v_nama, v_jk, v_kelas, _sandi_siswa(), true)
      returning id into v_id;
    else
      update siswa set nisn = v_nisn, nis = v_nis, nama = v_nama, jk = v_jk where id = p_id;
      v_id := p_id;
    end if;
  exception when unique_violation then
    raise exception 'NISN % sudah dipakai siswa lain.', v_nisn;
  end;
  return json_build_object('ok', true, 'id', v_id);
end $$;

create or replace function wali_siswa_aktif(p_id bigint, p_aktif boolean) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_kelas bigint;
begin
  select kelas_id into v_kelas from siswa where id = p_id;
  if v_kelas is null or not _wali_dari(v_kelas) then
    raise exception 'Anda bukan wali kelas siswa ini.' using errcode = '42501';
  end if;
  update siswa set aktif = coalesce(p_aktif, false) where id = p_id;
  return json_build_object('ok', true);
end $$;

revoke all on function wali_kelas_saya(), _wali_dari(bigint), _sandi_siswa(), wali_siswa_data(),
  wali_siswa_simpan(bigint, bigint, text, text, text, text), wali_siswa_aktif(bigint, boolean) from public, anon;
grant execute on function wali_kelas_saya(), wali_siswa_data(),
  wali_siswa_simpan(bigint, bigint, text, text, text, text), wali_siswa_aktif(bigint, boolean) to authenticated;
