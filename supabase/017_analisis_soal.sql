-- =====================================================================
-- 017 — Analisis Soal: data skor & jawaban per soal untuk satu jadwal
--       (atau semua jadwal dengan bank soal yang sama di semester itu).
-- Perhitungan (tingkat kesukaran, daya beda, pengecoh, reliabilitas)
-- dilakukan di halaman analisis-soal.html.
-- Akses sama dengan Hasil Ujian: operator, guru pemilik bank / pembuat jadwal.
-- =====================================================================

create or replace function analisis_soal(p_ujian_id bigint, p_gabung boolean default false) returns json
language plpgsql security definer set search_path = public as $$
declare
  u ujian;
  v_ids bigint[];
begin
  select * into u from ujian where id = p_ujian_id;
  if not found then raise exception 'Jadwal tidak ditemukan.'; end if;
  if not _boleh_nilai(u.id) then raise exception 'Anda tidak punya akses ke jadwal ini.'; end if;

  if p_gabung then
    select array_agg(x.id) into v_ids from ujian x
     where x.bank_soal_id = u.bank_soal_id and x.periode_id = u.periode_id and _boleh_nilai(x.id);
  else
    v_ids := array[u.id];
  end if;
  perform _tutup_kadaluarsa(i, null) from unnest(v_ids) i;

  return json_build_object(
    'ujian', (select json_build_object('kode', b.kode, 'mapel', m.nama, 'bahasa', b.bahasa,
                                       'komposisi', b.komposisi, 'jadwal', array_length(v_ids, 1))
                from bank_soal b left join mapel m on m.id = b.mapel_id where b.id = u.bank_soal_id),
    'soal', coalesce((
      select json_agg(json_build_object('id', s.id, 'nomor', s.nomor, 'tipe', s.tipe, 'pertanyaan', s.pertanyaan,
                                        'opsi', s.opsi, 'kunci', s.kunci) order by s.nomor)
        from soal s where s.bank_soal_id = u.bank_soal_id), '[]'::json),
    'peserta', coalesce((
      select json_agg(json_build_object(
               'kelas', k.nama, 'nilai', coalesce(h.nilai_akhir, h.nilai_otomatis),
               'j', (select coalesce(json_object_agg(e ->> 's', json_build_array(jw.jawaban, jw.skor)), '{}'::json)
                       from jsonb_array_elements(h.urutan) e
                       left join jawaban jw on jw.hasil_id = h.id and jw.soal_id = (e ->> 's')::bigint)))
        from hasil_ujian h
        join siswa s on s.id = h.siswa_id
        left join kelas k on k.id = s.kelas_id
       where h.ujian_id = any (v_ids) and h.status = 'selesai'), '[]'::json));
end $$;

revoke all on function analisis_soal(bigint, boolean) from public, anon;
grant execute on function analisis_soal(bigint, boolean) to authenticated;
