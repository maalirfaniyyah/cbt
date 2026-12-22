-- 006: Jabatan guru, mapel & kelas yang diajar, pembina ekskul (per semester / periode)
-- Wali kelas TIDAK disimpan di sini: tetap dari kelas.wali_guru_id (ditampilkan otomatis).

-- Master jabatan (operator boleh menambah)
create table jabatan (
  id      bigint generated always as identity primary key,
  nama    text not null unique,
  urutan  smallint not null default 99
);

insert into jabatan (nama, urutan) values
  ('Kepala Madrasah', 1),
  ('Wakamad Kurikulum', 2),
  ('Wakamad Kesiswaan', 3),
  ('Wakamad Sarana Prasarana', 4),
  ('Wakamad Humas', 5),
  ('Bendahara', 6),
  ('Guru', 7),
  ('Guru BK', 8),
  ('Pembina OSIS', 9),
  ('Staf TU', 10);

create table guru_jabatan (
  periode_id  bigint not null references periode (id) on delete cascade,
  guru_id     bigint not null references guru (id) on delete cascade,
  jabatan_id  bigint not null references jabatan (id) on delete restrict,
  primary key (periode_id, guru_id, jabatan_id)
);

-- Satu baris = satu mapel yang diampu guru; kelas_ids = daftar kelas yang diajar.
create table mengajar (
  periode_id  bigint not null references periode (id) on delete cascade,
  guru_id     bigint not null references guru (id) on delete cascade,
  mapel_id    bigint not null references mapel (id) on delete restrict,
  kelas_ids   bigint[] not null default '{}',
  primary key (periode_id, guru_id, mapel_id)
);

create table pembina_ekskul (
  periode_id  bigint not null references periode (id) on delete cascade,
  guru_id     bigint not null references guru (id) on delete cascade,
  ekskul_id   bigint not null references ekstrakurikuler (id) on delete restrict,
  primary key (periode_id, guru_id, ekskul_id)
);

-- RLS: operator penuh, guru hanya membaca
do $$
declare t text;
begin
  foreach t in array array['jabatan', 'guru_jabatan', 'mengajar', 'pembina_ekskul'] loop
    execute format('alter table %I enable row level security', t);
    execute format(
      'create policy operator_penuh on %I for all to authenticated
         using (peran_saya() = ''operator'') with check (peran_saya() = ''operator'')', t);
    execute format(
      'create policy guru_baca on %I for select to authenticated using (peran_saya() = ''guru'')', t);
    execute format('revoke all on %I from anon', t);
    execute format('grant select, insert, update, delete on %I to authenticated', t);
  end loop;
end $$;

-- Simpan jabatan + mengajar + ekskul satu guru di periode aktif (sekaligus, satu transaksi).
-- p_mengajar: [{"mapel_id": 1, "kelas_ids": [3, 4]}, ...]
create or replace function simpan_jabatan_guru(
  p_guru bigint, p_jabatan bigint[], p_ekskul bigint[], p_mengajar jsonb
) returns void
language plpgsql security invoker set search_path = public as $$
declare v_p bigint;
begin
  if peran_saya() is distinct from 'operator' then
    raise exception 'Hanya operator yang dapat mengatur jabatan guru.';
  end if;
  select id into v_p from periode where aktif;
  if v_p is null then raise exception 'Belum ada periode aktif. Atur di Tahun Pelajaran.'; end if;

  delete from guru_jabatan   where periode_id = v_p and guru_id = p_guru;
  delete from mengajar       where periode_id = v_p and guru_id = p_guru;
  delete from pembina_ekskul where periode_id = v_p and guru_id = p_guru;

  insert into guru_jabatan (periode_id, guru_id, jabatan_id)
    select distinct v_p, p_guru, x from unnest(coalesce(p_jabatan, '{}')) x;
  insert into pembina_ekskul (periode_id, guru_id, ekskul_id)
    select distinct v_p, p_guru, x from unnest(coalesce(p_ekskul, '{}')) x;
  insert into mengajar (periode_id, guru_id, mapel_id, kelas_ids)
    select v_p, p_guru, (e ->> 'mapel_id')::bigint,
           coalesce(array(select distinct jsonb_array_elements_text(e -> 'kelas_ids')::bigint), '{}')
    from jsonb_array_elements(coalesce(p_mengajar, '[]'::jsonb)) e;
end $$;

-- Salin jabatan + mengajar + ekskul SEMUA guru dari periode lain ke periode aktif.
-- Data periode aktif yang sudah ada akan diganti.
create or replace function salin_jabatan_guru(p_dari bigint) returns void
language plpgsql security invoker set search_path = public as $$
declare v_ke bigint;
begin
  if peran_saya() is distinct from 'operator' then
    raise exception 'Hanya operator yang dapat menyalin jabatan guru.';
  end if;
  select id into v_ke from periode where aktif;
  if v_ke is null then raise exception 'Belum ada periode aktif.'; end if;
  if v_ke = p_dari then raise exception 'Periode sumber sama dengan periode aktif.'; end if;

  delete from guru_jabatan   where periode_id = v_ke;
  delete from mengajar       where periode_id = v_ke;
  delete from pembina_ekskul where periode_id = v_ke;

  insert into guru_jabatan (periode_id, guru_id, jabatan_id)
    select v_ke, guru_id, jabatan_id from guru_jabatan where periode_id = p_dari;
  insert into mengajar (periode_id, guru_id, mapel_id, kelas_ids)
    select v_ke, guru_id, mapel_id, kelas_ids from mengajar where periode_id = p_dari;
  insert into pembina_ekskul (periode_id, guru_id, ekskul_id)
    select v_ke, guru_id, ekskul_id from pembina_ekskul where periode_id = p_dari;
end $$;

revoke all on function simpan_jabatan_guru(bigint, bigint[], bigint[], jsonb) from public, anon;
revoke all on function salin_jabatan_guru(bigint) from public, anon;
grant execute on function simpan_jabatan_guru(bigint, bigint[], bigint[], jsonb) to authenticated;
grant execute on function salin_jabatan_guru(bigint) to authenticated;
