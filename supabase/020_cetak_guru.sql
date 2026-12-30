-- =====================================================================
-- 020 — Cetak untuk guru (keputusan Amed 2026-12-30: "1b 2a")
--   Guru boleh mencetak SEMUA dokumen (kartu, daftar hadir, berita acara,
--   label meja, daftar pintu) untuk semua siswa, TANPA password ujian.
--   Password hanya untuk operator (tetap dibaca langsung dari tabel siswa).
-- Guru tidak punya akses baca ke tabel siswa/peserta (dan bank soal guru
-- lain), jadi data untuk Cetak diambil lewat fungsi ini. Hanya kolom yang
-- dipakai dokumen cetak yang dikirim.
-- =====================================================================

create or replace function cetak_data(p_periode_id bigint) returns json
language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce(peran_saya()::text, '') not in ('operator', 'guru') then
    raise exception 'Tidak berhak' using errcode = '42501';
  end if;
  return json_build_object(
    'siswa', (select coalesce(json_agg(json_build_object(
                'id', s.id, 'nisn', s.nisn, 'nis', s.nis, 'nama', s.nama, 'jk', s.jk, 'kelas_id', s.kelas_id)
                order by s.nama), '[]'::json)
                from siswa s where s.aktif and s.kelas_id is not null),
    'peserta', (select coalesce(json_agg(json_build_object(
                  'siswa_id', p.siswa_id, 'ruang_id', p.ruang_id, 'sesi_id', p.sesi_id, 'urut', p.urut)), '[]'::json)
                  from peserta p where p.periode_id = p_periode_id),
    'bank', (select coalesce(json_object_agg(u.id, json_build_object(
               'kode', b.kode, 'nama', b.nama, 'mapel', json_build_object('nama', m.nama))), '{}'::json)
               from ujian u join bank_soal b on b.id = u.bank_soal_id left join mapel m on m.id = b.mapel_id
              where u.periode_id = p_periode_id)
  );
end $$;

revoke all on function cetak_data(bigint) from public, anon;
grant execute on function cetak_data(bigint) to authenticated;
