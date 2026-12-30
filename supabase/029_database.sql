-- =====================================================================
-- 029 — Menu Database (khusus operator)
--   Backup      : db_cadangan_info(), db_cadangan_ambil(tabel, offset, batas)
--   Pulihkan    : db_pulih_mulai() → db_pulih_kirim(sesi, tabel, baris)… →
--                 db_pulih_terapkan(sesi, langkah) berulang sampai selesai.
--                 Data dikirim dulu ke tabel penampung (belum mengubah apa pun);
--                 penerapan bertahap dan bisa dilanjutkan bila terputus.
--   Data Manager: db_statistik(), db_hapus_periode(periode, 'HAPUS'),
--                 db_bersihkan(hari_log)
-- Akun login (auth), salinan sandi (akun_sandi), dan file Storage (gambar
-- soal, foto guru) TIDAK ikut dicadangkan/dipulihkan; akun tetap seperti
-- sekarang, hanya kaitan akun → guru (profil.guru_id) yang dipulihkan.
-- =====================================================================

-- urutan = urutan pemulihan (induk dulu)
create or replace function _db_tabel() returns text[] language sql immutable as $$
  select array['sekolah','periode','jurusan','guru','kelas','siswa','mapel','jenis_ujian','ruang','sesi',
               'ekstrakurikuler','jabatan','guru_jabatan','mengajar','pembina_ekskul','peserta','pengawas_ruang',
               'bank_soal','soal','ujian','pengawas','hasil_ujian','jawaban','pengumuman','log_aktivitas','profil']
$$;

create or replace function _wajib_operator() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null or coalesce(peran_saya()::text, '') <> 'operator' then
    raise exception 'Hanya operator yang boleh mengelola database.' using errcode = '42501';
  end if;
end $$;

-- kolom kunci utama (untuk urutan pengambilan yang stabil)
create or replace function _db_pk(p_tabel text) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(string_agg(quote_ident(a.attname), ', ' order by array_position(i.indkey::int2[], a.attnum)), '1')
    from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any (i.indkey)
   where i.indrelid = ('public.' || quote_ident(p_tabel))::regclass and i.indisprimary
$$;

-- ---------------------------------------------------------------- backup
create or replace function db_cadangan_info() returns json
language plpgsql security definer set search_path = public as $$
declare
  t text;
  v_n bigint;
  v_tabel json[] := '{}';
begin
  perform _wajib_operator();
  foreach t in array _db_tabel() loop
    execute format('select count(*) from %I', t) into v_n;
    v_tabel := v_tabel || json_build_object('nama', t, 'baris', v_n);
  end loop;
  return json_build_object('versi', 29, 'aplikasi', 'A-CBT', 'dibuat', now(),
    'sekolah', (select nama from sekolah limit 1), 'tabel', array_to_json(v_tabel));
end $$;

create or replace function db_cadangan_ambil(p_tabel text, p_offset int, p_batas int) returns json
language plpgsql security definer set search_path = public as $$
declare
  v json;
begin
  perform _wajib_operator();
  if not p_tabel = any (_db_tabel()) then raise exception 'Tabel % tidak dikenal.', p_tabel; end if;
  if p_tabel = 'profil' then
    select coalesce(json_agg(json_build_object('id', id, 'peran', peran, 'nama', nama, 'guru_id', guru_id) order by id), '[]')
      into v from (select * from profil order by id offset greatest(p_offset, 0) limit least(greatest(p_batas, 1), 5000)) x;
  else
    execute format('select coalesce(json_agg(to_json(x)), ''[]'') from (select * from %I order by %s offset %s limit %s) x',
                   p_tabel, _db_pk(p_tabel), greatest(p_offset, 0), least(greatest(p_batas, 1), 5000)) into v;
  end if;
  return v;
end $$;

-- ---------------------------------------------------------------- pulihkan
create table if not exists db_pulih_sesi (
  id       uuid primary key default gen_random_uuid(),
  user_id  uuid not null,
  dibuat   timestamptz not null default now(),
  langkah  int not null default 0,       -- 0 = belum dikosongkan; n = bagian ke-n sudah diterapkan
  selesai  boolean not null default false
);
create table if not exists db_pulih_data (
  sesi   uuid not null references db_pulih_sesi (id) on delete cascade,
  urut   int not null,
  tabel  text not null,
  baris  jsonb not null,
  primary key (sesi, urut)
);
alter table db_pulih_sesi enable row level security;
alter table db_pulih_data enable row level security;
revoke all on db_pulih_sesi, db_pulih_data from anon, authenticated;

create or replace function db_pulih_mulai() returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v uuid;
begin
  perform _wajib_operator();
  delete from db_pulih_sesi where user_id = auth.uid() or dibuat < now() - interval '1 day';
  insert into db_pulih_sesi (user_id) values (auth.uid()) returning id into v;
  return v;
end $$;

create or replace function db_pulih_kirim(p_sesi uuid, p_urut int, p_tabel text, p_baris jsonb) returns int
language plpgsql security definer set search_path = public as $$
begin
  perform _wajib_operator();
  if not exists (select 1 from db_pulih_sesi where id = p_sesi and user_id = auth.uid() and langkah = 0) then
    raise exception 'Sesi pemulihan tidak ditemukan atau sudah berjalan. Mulai ulang pemulihan.';
  end if;
  if not p_tabel = any (_db_tabel()) then raise exception 'Tabel % tidak dikenal.', p_tabel; end if;
  if jsonb_typeof(p_baris) <> 'array' then raise exception 'Format data % salah.', p_tabel; end if;
  insert into db_pulih_data (sesi, urut, tabel, baris) values (p_sesi, p_urut, p_tabel, p_baris)
    on conflict (sesi, urut) do update set tabel = excluded.tabel, baris = excluded.baris;
  return jsonb_array_length(p_baris);
end $$;

-- Panggil berulang dengan langkah yang dikembalikan sampai selesai = true.
--   langkah 0  : periksa & kosongkan data lama
--   langkah n  : masukkan bagian ke-n dari penampung
--   terakhir   : atur ulang nomor id, kaitan akun → guru, hapus penampung
create or replace function db_pulih_terapkan(p_sesi uuid) returns json
language plpgsql security definer set search_path = public as $$
declare
  s db_pulih_sesi;
  d db_pulih_data;
  v_total int;
  v_kol text;
  t text;
  v_profil jsonb;
begin
  perform _wajib_operator();
  select * into s from db_pulih_sesi where id = p_sesi and user_id = auth.uid() for update;
  if not found then raise exception 'Sesi pemulihan tidak ditemukan. Mulai ulang pemulihan.'; end if;
  if s.selesai then return json_build_object('selesai', true, 'langkah', s.langkah); end if;
  select count(*) into v_total from db_pulih_data where sesi = p_sesi;

  if s.langkah = 0 then
    if v_total = 0 then raise exception 'File cadangan kosong.'; end if;
    if not exists (select 1 from db_pulih_data where sesi = p_sesi and tabel = 'periode')
       or not exists (select 1 from db_pulih_data where sesi = p_sesi and tabel = 'siswa') then
      raise exception 'File cadangan tidak lengkap (tabel periode/siswa tidak ada).';
    end if;
    if exists (select 1 from hasil_ujian where status::text = 'mengerjakan' and batas > now()) then
      raise exception 'Masih ada siswa yang sedang mengerjakan ujian. Pemulihan ditunda sampai ujian selesai.';
    end if;
    -- simpan kaitan akun → guru yang sekarang, lalu lepas supaya guru bisa dihapus
    insert into db_pulih_data (sesi, urut, tabel, baris)
      select p_sesi, -1, '_profil_lama', coalesce(jsonb_agg(jsonb_build_object('id', id, 'guru_id', guru_id)), '[]')
        from profil where guru_id is not null
      on conflict (sesi, urut) do nothing;
    update profil set guru_id = null where guru_id is not null;
    truncate sekolah, periode, jurusan, kelas, siswa, mapel, jenis_ujian, ruang, sesi, ekstrakurikuler, jabatan,
             guru_jabatan, mengajar, pembina_ekskul, peserta, pengawas_ruang, bank_soal, soal, ujian, pengawas,
             hasil_ujian, jawaban, pengumuman, log_aktivitas, siswa_sesi, siswa_login_gagal;
    delete from guru;
    update db_pulih_sesi set langkah = 1 where id = p_sesi;
    return json_build_object('selesai', false, 'langkah', 1, 'total', v_total);
  end if;

  select * into d from db_pulih_data where sesi = p_sesi and urut >= s.langkah - 1 and urut >= 0 order by urut limit 1;
  if found then
    if d.tabel = 'profil' then
      update profil p set guru_id = (x->>'guru_id')::bigint
        from jsonb_array_elements(d.baris) x
       where p.id = (x->>'id')::uuid and (x->>'guru_id') is not null
         and exists (select 1 from guru g where g.id = (x->>'guru_id')::bigint);
    elsif jsonb_array_length(d.baris) > 0 then
      -- hanya kolom yang ada di tabel sekarang dan di file cadangan
      select string_agg(quote_ident(c.column_name), ', ' order by c.ordinal_position) into v_kol
        from information_schema.columns c
       where c.table_schema = 'public' and c.table_name = d.tabel
         and exists (select 1 from jsonb_array_elements(d.baris) r where r ? c.column_name);
      if d.tabel = 'pengumuman' then
        d.baris := (select jsonb_agg(case when exists (select 1 from auth.users u where u.id::text = r->>'dibuat_oleh')
                                          then r else jsonb_set(r, '{dibuat_oleh}', 'null') end)
                      from jsonb_array_elements(d.baris) r);
      end if;
      execute format('insert into %I (%s) overriding system value select %s from jsonb_populate_recordset(null::%I, $1)',
                     d.tabel, v_kol, v_kol, d.tabel) using d.baris;
    end if;
    update db_pulih_sesi set langkah = d.urut + 2 where id = p_sesi;
    return json_build_object('selesai', false, 'langkah', d.urut + 2, 'total', v_total, 'tabel', d.tabel);
  end if;

  -- langkah akhir
  foreach t in array _db_tabel() loop
    if exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = t and column_name = 'id' and is_identity = 'YES') then
      execute format('select setval(pg_get_serial_sequence(%L, ''id''), coalesce((select max(id) from %I), 0) + 1, false)', t, t);
    end if;
  end loop;
  -- akun yang tidak ada di file cadangan: kembalikan kaitan lamanya bila guru itu masih ada
  select baris into v_profil from db_pulih_data where sesi = p_sesi and urut = -1;
  update profil p set guru_id = (x->>'guru_id')::bigint
    from jsonb_array_elements(coalesce(v_profil, '[]')) x
   where p.id = (x->>'id')::uuid and p.guru_id is null
     and not exists (select 1 from db_pulih_data dd, jsonb_array_elements(dd.baris) y
                      where dd.sesi = p_sesi and dd.tabel = 'profil' and y->>'id' = p.id::text)
     and exists (select 1 from guru g where g.id = (x->>'guru_id')::bigint);
  -- tanggal ubah bank soal ikut tersentuh saat soal dimasukkan; kembalikan dari cadangan
  update bank_soal b set diubah = (x->>'diubah')::timestamptz
    from db_pulih_data dd, jsonb_array_elements(dd.baris) x
   where dd.sesi = p_sesi and dd.tabel = 'bank_soal' and b.id = (x->>'id')::bigint and x ? 'diubah';
  update db_pulih_sesi set selesai = true where id = p_sesi;
  delete from db_pulih_data where sesi = p_sesi;
  return json_build_object('selesai', true, 'langkah', s.langkah, 'total', v_total);
end $$;

-- ---------------------------------------------------------------- data manager
create or replace function db_statistik() returns json
language plpgsql security definer set search_path = public as $$
declare
  t text;
  v_n bigint;
  v_tabel json[] := '{}';
  v_storage json;
begin
  perform _wajib_operator();
  foreach t in array _db_tabel() || array['siswa_sesi', 'siswa_login_gagal'] loop
    execute format('select count(*) from %I', t) into v_n;
    v_tabel := v_tabel || json_build_object('nama', t, 'baris', v_n, 'ukuran', pg_total_relation_size(('public.' || t)::regclass));
  end loop;
  begin
    execute $q$select json_build_object('file', count(*), 'ukuran', coalesce(sum((metadata->>'size')::bigint), 0))
                 from storage.objects$q$ into v_storage;
  exception when others then v_storage := null;
  end;
  return json_build_object(
    'ukuran_db', pg_database_size(current_database()),
    'storage', v_storage,
    'tabel', array_to_json(v_tabel),
    'periode', coalesce((
      select json_agg(json_build_object('id', p.id, 'tahun', p.tahun, 'semester', p.semester, 'aktif', p.aktif,
               'ujian', (select count(*) from ujian u where u.periode_id = p.id),
               'hasil', (select count(*) from hasil_ujian h join ujian u on u.id = h.ujian_id where u.periode_id = p.id),
               'jawaban', (select count(*) from jawaban j join hasil_ujian h on h.id = j.hasil_id join ujian u on u.id = h.ujian_id where u.periode_id = p.id),
               'peserta', (select count(*) from peserta x where x.periode_id = p.id),
               'pengawas_ruang', (select count(*) from pengawas_ruang x where x.periode_id = p.id),
               'bank_soal', (select count(*) from bank_soal b where b.periode_id = p.id))
             order by p.tahun desc, p.semester desc)
        from periode p), '[]'),
    'log', json_build_object('baris', (select count(*) from log_aktivitas), 'terlama', (select min(waktu) from log_aktivitas),
                             'lama30', (select count(*) from log_aktivitas where waktu < now() - interval '30 days'),
                             'lama90', (select count(*) from log_aktivitas where waktu < now() - interval '90 days')),
    'sesi', json_build_object('siswa_sesi', (select count(*) from siswa_sesi),
                              'kedaluwarsa', (select count(*) from siswa_sesi where terakhir < now() - interval '12 hours'),
                              'login_gagal', (select count(*) from siswa_login_gagal),
                              'login_gagal_lama', (select count(*) from siswa_login_gagal where waktu < now() - interval '1 day')));
end $$;

-- hapus jadwal + hasil + jawaban + pengawas + nomor peserta + alokasi pengawas satu periode (bank soal tetap)
create or replace function db_hapus_periode(p_periode_id bigint, p_konfirmasi text) returns json
language plpgsql security definer set search_path = public as $$
declare
  p periode;
  v_jawab bigint; v_hasil bigint; v_ujian bigint; v_peserta bigint; v_pr bigint; v_pg bigint;
begin
  perform _wajib_operator();
  if p_konfirmasi is distinct from 'HAPUS' then raise exception 'Konfirmasi salah. Ketik HAPUS.'; end if;
  select * into p from periode where id = p_periode_id;
  if not found then raise exception 'Periode tidak ditemukan.'; end if;
  if p.aktif then raise exception 'Periode aktif tidak boleh dihapus datanya. Aktifkan periode lain dulu.'; end if;
  if exists (select 1 from hasil_ujian h join ujian u on u.id = h.ujian_id
              where u.periode_id = p_periode_id and h.status::text = 'mengerjakan' and h.batas > now()) then
    raise exception 'Masih ada siswa yang sedang mengerjakan ujian di periode ini.';
  end if;
  delete from jawaban j using hasil_ujian h, ujian u
   where j.hasil_id = h.id and h.ujian_id = u.id and u.periode_id = p_periode_id;
  get diagnostics v_jawab = row_count;
  delete from hasil_ujian h using ujian u where h.ujian_id = u.id and u.periode_id = p_periode_id;
  get diagnostics v_hasil = row_count;
  delete from pengawas g using ujian u where g.ujian_id = u.id and u.periode_id = p_periode_id;
  get diagnostics v_pg = row_count;
  delete from ujian where periode_id = p_periode_id;
  get diagnostics v_ujian = row_count;
  delete from peserta where periode_id = p_periode_id;
  get diagnostics v_peserta = row_count;
  delete from pengawas_ruang where periode_id = p_periode_id;
  get diagnostics v_pr = row_count;
  return json_build_object('periode', p.tahun || ' ' || case when p.semester = 1 then 'Ganjil' else 'Genap' end,
    'jawaban', v_jawab, 'hasil', v_hasil, 'pengawas', v_pg, 'ujian', v_ujian, 'peserta', v_peserta, 'pengawas_ruang', v_pr);
end $$;

-- p_log_hari: null = log tidak dihapus; 0 = semua log; n = log lebih lama dari n hari
create or replace function db_bersihkan(p_log_hari int) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_sesi bigint; v_gagal bigint; v_log bigint := 0;
begin
  perform _wajib_operator();
  delete from siswa_sesi where terakhir < now() - interval '12 hours';
  get diagnostics v_sesi = row_count;
  delete from siswa_login_gagal where waktu < now() - interval '1 day';
  get diagnostics v_gagal = row_count;
  if p_log_hari is not null then
    delete from log_aktivitas where waktu < now() - make_interval(days => greatest(p_log_hari, 0));
    get diagnostics v_log = row_count;
  end if;
  delete from db_pulih_sesi where dibuat < now() - interval '1 day';
  return json_build_object('sesi', v_sesi, 'login_gagal', v_gagal, 'log', v_log);
end $$;

do $$
declare f text;
begin
  foreach f in array array['_db_tabel()', '_wajib_operator()', '_db_pk(text)', 'db_cadangan_info()', 'db_cadangan_ambil(text, int, int)',
                           'db_pulih_mulai()', 'db_pulih_kirim(uuid, int, text, jsonb)', 'db_pulih_terapkan(uuid)',
                           'db_statistik()', 'db_hapus_periode(bigint, text)', 'db_bersihkan(int)'] loop
    execute format('revoke all on function %s from public, anon', f);
  end loop;
  foreach f in array array['db_cadangan_info()', 'db_cadangan_ambil(text, int, int)', 'db_pulih_mulai()',
                           'db_pulih_kirim(uuid, int, text, jsonb)', 'db_pulih_terapkan(uuid)',
                           'db_statistik()', 'db_hapus_periode(bigint, text)', 'db_bersihkan(int)'] loop
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
