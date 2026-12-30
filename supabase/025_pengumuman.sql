-- =====================================================================
-- 025 — Pengumuman
-- Sasaran:
--   semua  : operator, guru, siswa
--   guru   : guru & operator
--   siswa  : semua siswa (guru & operator juga bisa membaca)
--   kelas  : siswa di kelas tertentu (kelas_ids)
-- Pengirim:
--   operator   : sasaran apa pun, boleh menandai "Penting" (disematkan di atas)
--   guru/wali  : hanya sasaran "kelas", untuk kelas yang ia walikan atau ia ajar
--                pada periode aktif (Jabatan Guru → mengajar)
-- Mengubah/menghapus: operator semua pengumuman; guru hanya miliknya.
-- Tabel tertutup; semua akses lewat fungsi di bawah.
-- Pengumuman oleh guru ikut tercatat di Catatan Aktivitas (024).
-- =====================================================================

create table if not exists pengumuman (
  id            bigint generated always as identity primary key,
  judul         text not null check (length(judul) between 3 and 150),
  isi           text not null check (length(isi) between 1 and 5000),
  sasaran       text not null check (sasaran in ('semua', 'guru', 'siswa', 'kelas')),
  kelas_ids     bigint[] not null default '{}',
  penting       boolean not null default false,
  sampai        date,                                  -- tampil sampai tanggal ini (null = selamanya)
  dibuat        timestamptz not null default now(),
  diubah        timestamptz,
  dibuat_oleh   uuid references auth.users (id) on delete set null,
  nama_pembuat  text,
  peran_pembuat text
);
create index if not exists pengumuman_dibuat on pengumuman (dibuat desc);

alter table pengumuman enable row level security;
revoke all on pengumuman from anon, authenticated;

-- kelas yang boleh dituju guru: kelas yang ia walikan + kelas yang ia ajar di periode aktif
create or replace function _kelas_guru() returns bigint[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct k), '{}') from (
    select id k from kelas where guru_saya() is not null and wali_guru_id = guru_saya()
    union
    select unnest(m.kelas_ids) from mengajar m join periode p on p.id = m.periode_id and p.aktif
     where guru_saya() is not null and m.guru_id = guru_saya()
  ) x where k is not null
$$;

create or replace function _pengumuman_json(p pengumuman, p_boleh boolean) returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'id', p.id, 'judul', p.judul, 'isi', p.isi, 'sasaran', p.sasaran, 'kelas_ids', p.kelas_ids,
    'kelas', (select coalesce(json_agg(k.nama order by k.tingkat, k.nama), '[]'::json) from kelas k where k.id = any (p.kelas_ids)),
    'penting', p.penting, 'sampai', p.sampai, 'dibuat', p.dibuat, 'diubah', p.diubah,
    'pembuat', p.nama_pembuat, 'peran', p.peran_pembuat,
    'milik', p.dibuat_oleh = auth.uid(), 'boleh_ubah', p_boleh,
    'kedaluwarsa', p.sampai is not null and p.sampai < (now() at time zone 'Asia/Jakarta')::date)
$$;

-- kelas yang bisa dipilih di form (operator: semua kelas; guru: kelasnya)
create or replace function pengumuman_kelas_saya() returns json
language plpgsql stable security definer set search_path = public as $$
declare
  v_op boolean := coalesce(peran_saya()::text, '') = 'operator';
begin
  if not v_op and coalesce(peran_saya()::text, '') <> 'guru' then
    raise exception 'Tidak punya akses' using errcode = '42501';
  end if;
  return (select coalesce(json_agg(json_build_object('id', k.id, 'nama', k.nama,
                    'wali', k.wali_guru_id is not null and k.wali_guru_id = guru_saya()) order by k.tingkat, k.nama), '[]'::json)
            from kelas k where v_op or k.id = any (_kelas_guru()));
end $$;

-- daftar untuk operator & guru
create or replace function pengumuman_daftar() returns json
language plpgsql stable security definer set search_path = public as $$
declare
  v_op boolean := coalesce(peran_saya()::text, '') = 'operator';
  v_kelas bigint[];
  v_hari date := (now() at time zone 'Asia/Jakarta')::date;
begin
  if not v_op and coalesce(peran_saya()::text, '') <> 'guru' then
    raise exception 'Tidak punya akses' using errcode = '42501';
  end if;
  v_kelas := case when v_op then '{}' else _kelas_guru() end;
  return (select coalesce(json_agg(_pengumuman_json(p, v_op or p.dibuat_oleh = auth.uid())
                                   order by p.penting desc, p.dibuat desc), '[]'::json)
            from pengumuman p
           where v_op or p.dibuat_oleh = auth.uid()
              or ((p.sampai is null or p.sampai >= v_hari)
                  and (p.sasaran in ('semua', 'guru', 'siswa') or p.kelas_ids && v_kelas)));
end $$;

-- untuk siswa (halaman ujian), memakai token login siswa
create or replace function siswa_pengumuman(p_token text) returns json
language plpgsql security definer set search_path = public as $$
declare
  r siswa_sesi;
  v_kelas bigint;
  v_hari date := (now() at time zone 'Asia/Jakarta')::date;
begin
  r := _siswa_sesi(p_token);
  if r.siswa_id is null then return _gagal('Sesi login berakhir. Silakan login lagi.', true); end if;
  select kelas_id into v_kelas from siswa where id = r.siswa_id and aktif;
  return json_build_object('ok', true, 'pengumuman', (
    select coalesce(json_agg(json_build_object('id', p.id, 'judul', p.judul, 'isi', p.isi, 'penting', p.penting,
                                               'dibuat', p.dibuat, 'pembuat', p.nama_pembuat)
                             order by p.penting desc, p.dibuat desc), '[]'::json)
      from pengumuman p
     where (p.sampai is null or p.sampai >= v_hari)
       and (p.sasaran in ('semua', 'siswa') or (p.sasaran = 'kelas' and v_kelas = any (p.kelas_ids)))));
end $$;

create or replace function pengumuman_simpan(p_id bigint, p_judul text, p_isi text, p_sasaran text,
                                             p_kelas_ids bigint[], p_penting boolean, p_sampai date) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_peran text := coalesce(peran_saya()::text, '');
  v_judul text := trim(coalesce(p_judul, ''));
  v_isi text := trim(coalesce(p_isi, ''));
  v_kelas bigint[] := coalesce((select array_agg(distinct x) from unnest(p_kelas_ids) x where x is not null), '{}');
  v_lama pengumuman;
  v_id bigint;
begin
  if v_peran not in ('operator', 'guru') then raise exception 'Tidak punya akses' using errcode = '42501'; end if;
  if p_id is not null then
    select * into v_lama from pengumuman where id = p_id;
    if not found then raise exception 'Pengumuman tidak ditemukan.'; end if;
    if v_peran <> 'operator' and v_lama.dibuat_oleh is distinct from auth.uid() then
      raise exception 'Anda hanya bisa mengubah pengumuman milik sendiri.' using errcode = '42501';
    end if;
  end if;
  if length(v_judul) < 3 then raise exception 'Judul minimal 3 karakter.'; end if;
  if length(v_judul) > 150 then raise exception 'Judul maksimal 150 karakter.'; end if;
  if v_isi = '' then raise exception 'Isi pengumuman wajib diisi.'; end if;
  if length(v_isi) > 5000 then raise exception 'Isi pengumuman maksimal 5000 karakter.'; end if;
  if p_sasaran not in ('semua', 'guru', 'siswa', 'kelas') then raise exception 'Sasaran tidak valid.'; end if;
  if p_sasaran = 'kelas' and cardinality(v_kelas) = 0 then raise exception 'Pilih minimal satu kelas.'; end if;
  if p_sasaran <> 'kelas' then v_kelas := '{}'; end if;
  if v_peran = 'guru' then
    if p_sasaran <> 'kelas' then raise exception 'Guru hanya bisa mengirim pengumuman ke kelas.'; end if;
    if not (v_kelas <@ _kelas_guru()) then raise exception 'Ada kelas yang bukan kelas Anda (wali/mengajar).'; end if;
  end if;

  if p_id is null then
    insert into pengumuman (judul, isi, sasaran, kelas_ids, penting, sampai, dibuat_oleh, nama_pembuat, peran_pembuat)
    values (v_judul, v_isi, p_sasaran, v_kelas, v_peran = 'operator' and coalesce(p_penting, false), p_sampai,
            auth.uid(), (select nama from profil where id = auth.uid()), v_peran)
    returning id into v_id;
    perform _log('Pengumuman', 'Membuat pengumuman', v_judul, 'pengumuman-buat:' || v_id, null);
  else
    update pengumuman
       set judul = v_judul, isi = v_isi, sasaran = p_sasaran, kelas_ids = v_kelas,
           penting = case when v_peran = 'operator' then coalesce(p_penting, false) else penting end,
           sampai = p_sampai, diubah = now()
     where id = p_id;
    v_id := p_id;
    perform _log('Pengumuman', 'Mengubah pengumuman', v_judul, 'pengumuman-ubah:' || v_id, null);
  end if;
  return json_build_object('ok', true, 'id', v_id);
end $$;

create or replace function pengumuman_hapus(p_id bigint) returns json
language plpgsql security definer set search_path = public as $$
declare
  v pengumuman;
begin
  select * into v from pengumuman where id = p_id;
  if not found then raise exception 'Pengumuman tidak ditemukan.'; end if;
  if coalesce(peran_saya()::text, '') <> 'operator'
     and not (coalesce(peran_saya()::text, '') = 'guru' and v.dibuat_oleh = auth.uid()) then
    raise exception 'Anda hanya bisa menghapus pengumuman milik sendiri.' using errcode = '42501';
  end if;
  delete from pengumuman where id = p_id;
  perform _log('Pengumuman', 'Menghapus pengumuman', v.judul, 'pengumuman-hapus:' || p_id, null);
  return json_build_object('ok', true);
end $$;

revoke all on function _kelas_guru(), _pengumuman_json(pengumuman, boolean), pengumuman_kelas_saya(), pengumuman_daftar(),
  siswa_pengumuman(text), pengumuman_simpan(bigint, text, text, text, bigint[], boolean, date), pengumuman_hapus(bigint)
  from public, anon, authenticated;
grant execute on function pengumuman_kelas_saya(), pengumuman_daftar(),
  pengumuman_simpan(bigint, text, text, text, bigint[], boolean, date), pengumuman_hapus(bigint) to authenticated;
grant execute on function siswa_pengumuman(text) to anon, authenticated;
