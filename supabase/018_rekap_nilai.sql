-- =====================================================================
-- 018 — Rekap Nilai: nilai semua mapel per kelas untuk satu jenis ujian
--       di satu semester (siswa × mapel).
-- Akses : operator (semua kelas), wali kelas (semua mapel kelasnya),
--         guru lain (hanya mapel/jadwal dari bank soal miliknya).
-- Satu mapel punya beberapa jadwal (mis. beberapa ulangan harian)
--   -> nilai = rata-rata nilai akhir siswa dari jadwal-jadwal itu.
-- =====================================================================

-- kelas yang boleh dilihat untuk semester & jenis ujian ini
create or replace function rekap_kelas(p_periode_id bigint, p_jenis_ujian_id bigint) returns json
language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object('id', k.id, 'nama', k.nama, 'tingkat', k.tingkat,
                                             'wali', k.wali_guru_id is not null and k.wali_guru_id = guru_saya())
                           order by k.tingkat, k.nama), '[]'::json)
    from kelas k
   where peran_saya() in ('operator', 'guru')
     and ((peran_saya() = 'operator' or (guru_saya() is not null and k.wali_guru_id = guru_saya()))
          or exists (select 1 from ujian u
                      where u.periode_id = p_periode_id and u.jenis_ujian_id = p_jenis_ujian_id
                        and k.id = any (u.kelas_ids) and _boleh_nilai(u.id)))
$$;

create or replace function rekap_nilai(p_periode_id bigint, p_jenis_ujian_id bigint, p_kelas_id bigint) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_op boolean := coalesce(peran_saya() = 'operator', false);
  v_guru bigint := guru_saya();
  v_wali boolean;
  v_ids bigint[];
begin
  if not v_op and (v_guru is null or peran_saya() is distinct from 'guru') then
    raise exception 'Anda tidak punya akses ke rekap nilai.';
  end if;
  if not exists (select 1 from kelas where id = p_kelas_id) then raise exception 'Kelas tidak ditemukan.'; end if;
  v_wali := exists (select 1 from kelas where id = p_kelas_id and wali_guru_id = v_guru);

  -- jadwal untuk kelas ini (sasaran jadwal, atau ada siswa kelas ini yang mengerjakannya)
  select coalesce(array_agg(u.id), '{}') into v_ids
    from ujian u
   where u.periode_id = p_periode_id and u.jenis_ujian_id = p_jenis_ujian_id
     and (p_kelas_id = any (u.kelas_ids)
          or exists (select 1 from hasil_ujian h join siswa s on s.id = h.siswa_id
                      where h.ujian_id = u.id and s.kelas_id = p_kelas_id))
     and (v_op or v_wali or _boleh_nilai(u.id));
  if not v_op and not v_wali and cardinality(v_ids) = 0 then
    raise exception 'Anda tidak punya akses ke rekap kelas ini.';
  end if;
  perform _tutup_kadaluarsa(i, null) from unnest(v_ids) i;

  return json_build_object(
    'akses', case when v_op then 'operator' when v_wali then 'wali' else 'guru' end,
    'kelas', (select json_build_object('id', k.id, 'nama', k.nama, 'tingkat', k.tingkat,
                                       'wali', g.nama, 'wali_nip', g.nip)
                from kelas k left join guru g on g.id = k.wali_guru_id where k.id = p_kelas_id),
    'mapel', coalesce((
      select json_agg(json_build_object('id', m.id, 'kode', m.kode, 'nama', m.nama, 'kelompok', m.kelompok,
                                        'jadwal', x.n) order by m.kelompok nulls last, m.nama)
        from (select b.mapel_id, count(*) as n
                from ujian u join bank_soal b on b.id = u.bank_soal_id
               where u.id = any (v_ids) group by b.mapel_id) x
        join mapel m on m.id = x.mapel_id), '[]'::json),
    'siswa', coalesce((
      select json_agg(json_build_object('id', s.id, 'nisn', s.nisn, 'nama', s.nama, 'jk', s.jk,
               'n', (select coalesce(json_object_agg(t.mapel_id, json_build_object(
                                 'v', round(t.v, 2), 'j', t.j, 'e', t.e, 'm', t.m)), '{}'::json)
                       from (select b.mapel_id,
                                    avg(h.nilai_akhir) filter (where h.status = 'selesai') as v,
                                    count(h.nilai_akhir) filter (where h.status = 'selesai') as j,
                                    count(*) filter (where h.status = 'selesai' and h.nilai_akhir is null) as e,
                                    count(*) filter (where h.status = 'mengerjakan') as m
                               from hasil_ujian h
                               join ujian u on u.id = h.ujian_id
                               join bank_soal b on b.id = u.bank_soal_id
                              where h.siswa_id = s.id and h.ujian_id = any (v_ids)
                              group by b.mapel_id) t))
             order by s.nama)
        from siswa s
       where s.kelas_id = p_kelas_id
         and (s.aktif or exists (select 1 from hasil_ujian h where h.siswa_id = s.id and h.ujian_id = any (v_ids)))),
      '[]'::json));
end $$;

revoke all on function rekap_kelas(bigint, bigint) from public, anon;
revoke all on function rekap_nilai(bigint, bigint, bigint) from public, anon;
grant execute on function rekap_kelas(bigint, bigint) to authenticated;
grant execute on function rekap_nilai(bigint, bigint, bigint) to authenticated;
