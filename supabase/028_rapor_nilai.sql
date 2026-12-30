-- =====================================================================
-- 028 — Setting Rapor: sumber nilai untuk mengisi template RDM
-- rapor_nilai(periode, kelas, mapel) →
--   jadwal : jadwal mapel itu yang diikuti kelas tsb pada periode
--            (jenis ujian, tanggal, bank soal)
--   siswa  : siswa kelas tsb (aktif, atau pernah mengerjakan) dengan
--            NISN, NIS, nama, nilai akhir per jadwal { ujian_id: nilai }, dan
--            e = jadwal yang sudah selesai tapi essay-nya belum dinilai
-- Akses sama dengan Rekap Nilai: operator semua; wali kelas semua mapel di
-- kelasnya; guru hanya jadwal dari bank soal miliknya / yang ia buat.
-- Tidak mengubah data. File RDM diisi di browser (kolom Nilai saja).
-- =====================================================================

create or replace function rapor_nilai(p_periode_id bigint, p_kelas_id bigint, p_mapel_id bigint) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_op boolean := coalesce(peran_saya()::text, '') = 'operator';
  v_guru bigint := guru_saya();
  v_wali boolean;
  v_ids bigint[];
begin
  if not v_op and (v_guru is null or coalesce(peran_saya()::text, '') <> 'guru') then
    raise exception 'Anda tidak punya akses ke nilai rapor.' using errcode = '42501';
  end if;
  if not exists (select 1 from kelas where id = p_kelas_id) then raise exception 'Kelas tidak ditemukan.'; end if;
  v_wali := exists (select 1 from kelas where id = p_kelas_id and wali_guru_id = v_guru);

  select coalesce(array_agg(u.id), '{}') into v_ids
    from ujian u join bank_soal b on b.id = u.bank_soal_id
   where u.periode_id = p_periode_id and b.mapel_id = p_mapel_id
     and (p_kelas_id = any (u.kelas_ids)
          or exists (select 1 from hasil_ujian h join siswa s on s.id = h.siswa_id
                      where h.ujian_id = u.id and s.kelas_id = p_kelas_id))
     and (v_op or v_wali or _boleh_nilai(u.id));
  perform _tutup_kadaluarsa(i, null) from unnest(v_ids) i;

  return json_build_object(
    'akses', case when v_op then 'operator' when v_wali then 'wali' else 'guru' end,
    'jadwal', coalesce((
      select json_agg(json_build_object('id', u.id, 'tanggal', u.tanggal, 'jenis_id', j.id, 'jenis_kode', j.kode,
                                        'jenis', j.nama, 'bank', b.kode, 'bank_nama', b.nama,
                                        'harian', u.dibuat_guru_id is not null,
                                        'selesai', (select count(*) from hasil_ujian h join siswa s on s.id = h.siswa_id
                                                     where h.ujian_id = u.id and s.kelas_id = p_kelas_id and h.status::text = 'selesai'))
                      order by u.tanggal, u.id)
        from ujian u join bank_soal b on b.id = u.bank_soal_id join jenis_ujian j on j.id = u.jenis_ujian_id
       where u.id = any (v_ids)), '[]'::json),
    'siswa', coalesce((
      select json_agg(json_build_object('id', s.id, 'nisn', s.nisn, 'nis', s.nis, 'nama', s.nama, 'aktif', s.aktif,
               'n', (select coalesce(json_object_agg(h.ujian_id, round(h.nilai_akhir, 2)), '{}'::json)
                       from hasil_ujian h
                      where h.siswa_id = s.id and h.ujian_id = any (v_ids)
                        and h.status::text = 'selesai' and h.nilai_akhir is not null),
               'e', (select coalesce(json_agg(h.ujian_id), '[]'::json)          -- selesai tapi essay belum dinilai
                       from hasil_ujian h
                      where h.siswa_id = s.id and h.ujian_id = any (v_ids)
                        and h.status::text = 'selesai' and h.nilai_akhir is null))
             order by s.nama)
        from siswa s
       where s.kelas_id = p_kelas_id
         and (s.aktif or exists (select 1 from hasil_ujian h where h.siswa_id = s.id and h.ujian_id = any (v_ids)))),
      '[]'::json));
end $$;

revoke all on function rapor_nilai(bigint, bigint, bigint) from public, anon;
grant execute on function rapor_nilai(bigint, bigint, bigint) to authenticated;
