-- =====================================================================
-- 022 — User Siswa (User Management → Siswa), khusus OPERATOR
--   * user_siswa_status()        : status login tiap siswa (sesi, perangkat,
--                                  ujian yang sedang dikerjakan, terkunci
--                                  karena salah password berulang)
--   * user_siswa_reset_login(ids): lepas login & kunci perangkat semua ujian
--                                  yang sedang dikerjakan, hapus hitungan salah
--                                  password (siswa bisa login di perangkat lain)
-- Tabel siswa_sesi / siswa_login_gagal tetap tertutup dari website.
-- Password ujian tetap diubah langsung di tabel siswa (hak operator).
-- Catatan: login di Server Ujian lab tersimpan di laptop server, bukan di sini.
-- =====================================================================

create or replace function user_siswa_status() returns json
language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce(peran_saya()::text, '') <> 'operator' then
    raise exception 'Hanya operator' using errcode = '42501';
  end if;
  return (
    select coalesce(json_agg(json_build_object(
             'siswa_id', s.id,
             'login', ss.siswa_id is not null,
             'perangkat', right(ss.perangkat, 6),
             'masuk', ss.dibuat,
             'terakhir', ss.terakhir,
             'ujian', coalesce(h.n, 0),
             'gagal', coalesce(g.n, 0),
             'terkunci', coalesce(g.n, 0) >= 10)), '[]'::json)
      from siswa s
      left join lateral (select siswa_id, perangkat, dibuat, terakhir from siswa_sesi x
                          where x.siswa_id = s.id order by terakhir desc limit 1) ss on true
      left join lateral (select count(*) n from hasil_ujian x
                          where x.siswa_id = s.id and x.status = 'mengerjakan' and x.batas > now()) h on true
      left join lateral (select count(*) n from siswa_login_gagal x
                          where x.nisn = s.nisn and x.waktu > now() - interval '15 minutes') g on true
     where s.aktif
  );
end $$;

create or replace function user_siswa_reset_login(p_siswa_ids bigint[]) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_sesi int;
begin
  if coalesce(peran_saya()::text, '') <> 'operator' then
    raise exception 'Hanya operator' using errcode = '42501';
  end if;
  update hasil_ujian set perangkat = null
   where siswa_id = any (p_siswa_ids) and status = 'mengerjakan';
  delete from siswa_sesi where siswa_id = any (p_siswa_ids);
  get diagnostics v_sesi = row_count;
  delete from siswa_login_gagal
   where nisn in (select nisn from siswa where id = any (p_siswa_ids) and nisn is not null);
  return json_build_object('ok', true, 'siswa', coalesce(array_length(p_siswa_ids, 1), 0), 'sesi', v_sesi);
end $$;

revoke all on function user_siswa_status(), user_siswa_reset_login(bigint[]) from public, anon;
grant execute on function user_siswa_status(), user_siswa_reset_login(bigint[]) to authenticated;
