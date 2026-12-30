-- =====================================================================
-- 027 — Data Beranda guru (pengganti data contoh)
-- dashboard_guru() →
--   stats      : bank soal saya (siap/total, periode aktif), jadwal saya hari ini,
--                ruang yang saya awasi hari ini, lembar essay belum dinilai,
--                token jadwal saya hari ini
--   jadwal     : jadwal hari ini yang bank soalnya milik saya / saya buat
--                (mapel, kelas, jam, peserta, hadir, mengerjakan, selesai, status)
--   pengawasan : ruang + sesi yang saya awasi hari ini (seperti dashboard operator)
--   bank       : bank soal saya (terbaru dulu, maks 8)
--   wali       : kelas yang saya walikan (+ jumlah siswa aktif)
-- Hanya guru. Tidak mengubah data.
-- =====================================================================

create or replace function dashboard_guru() returns json
language plpgsql stable security definer set search_path = public as $$
declare
  v_guru bigint := guru_saya();
  v_hari date := (now() at time zone 'Asia/Jakarta')::date;
  v_periode bigint := (select id from periode where aktif order by id desc limit 1);
begin
  if coalesce(peran_saya()::text, '') <> 'guru' or v_guru is null then
    raise exception 'Hanya guru' using errcode = '42501';
  end if;

  return (
    with uj as (            -- jadwal saya hari ini
      select u.* from ujian u
       where u.tanggal = v_hari and u.aktif
         and (u.dibuat_guru_id = v_guru or exists (select 1 from bank_soal b where b.id = u.bank_soal_id and b.guru_id = v_guru))
    ),
    pr as (                 -- pengawasan saya hari ini
      select * from pengawas_ruang
       where tanggal = v_hari and guru_id = v_guru and periode_id = coalesce(v_periode, periode_id)
    ),
    hari as (               -- semua jadwal operator hari ini (untuk ruang yang diawasi)
      select u.* from ujian u where u.tanggal = v_hari and u.aktif and u.dibuat_guru_id is null
    ),
    essay as (              -- lembar selesai yang masih punya soal essay belum diberi skor
      select count(*) n from hasil_ujian h
       where h.status::text = 'selesai'
         and exists (select 1 from ujian u join bank_soal b on b.id = u.bank_soal_id
                      where u.id = h.ujian_id and (b.guru_id = v_guru or u.dibuat_guru_id = v_guru))
         and exists (select 1 from jsonb_array_elements(h.urutan) x
                       join soal s on s.id = (x ->> 's')::bigint and s.tipe::text = 'essay'
                       left join jawaban j on j.hasil_id = h.id and j.soal_id = s.id
                      where j.skor is null)
    )
    select json_build_object(
      'sekarang', now(),
      'tanggal', v_hari,
      'stats', json_build_object(
        'bank', (select count(*) from bank_soal where guru_id = v_guru and (v_periode is null or periode_id is null or periode_id = v_periode)),
        'bank_siap', (select count(*) from bank_soal where guru_id = v_guru and status::text = 'siap' and (v_periode is null or periode_id is null or periode_id = v_periode)),
        'jadwal', (select count(*) from uj),
        'pengawasan', (select count(*) from pr),
        'essay', (select n from essay),
        'token', (select coalesce(json_agg(distinct token), '[]'::json) from uj where pakai_token and token is not null)),
      'jadwal', (
        select coalesce(json_agg(t order by t.mulai nulls last, t.mapel), '[]'::json) from (
          select u.id, u.dibuat_guru_id is not null harian, u.lokal, u.token,
                 coalesce(b.nama, m.nama, b.kode) mapel, b.kode,
                 (select string_agg(k.nama, ', ' order by k.tingkat, k.nama) from kelas k where k.id = any (u.kelas_ids)) kelas,
                 w.mulai, w.akhir,
                 (select count(*) from siswa s where s.aktif and s.kelas_id = any (u.kelas_ids)) peserta,
                 (select count(*) from hasil_ujian h where h.ujian_id = u.id and h.status::text in ('mengerjakan', 'selesai')) hadir,
                 (select count(*) from hasil_ujian h where h.ujian_id = u.id and h.status::text = 'mengerjakan') mengerjakan,
                 (select count(*) from hasil_ujian h where h.ujian_id = u.id and h.status::text = 'selesai') selesai,
                 case
                   when exists (select 1 from hasil_ujian h where h.ujian_id = u.id and h.status::text = 'mengerjakan') then 'berlangsung'
                   when w.mulai is null then 'belum_diatur'
                   when now() < w.mulai then 'belum'
                   when now() <= w.akhir then 'berlangsung'
                   else 'selesai' end status
            from uj u
            join bank_soal b on b.id = u.bank_soal_id
            left join mapel m on m.id = b.mapel_id
            left join lateral (
              select min(t.mulai) mulai, max(t.akhir) akhir
                from (select s.kelas_id, min(s.id) sid from siswa s
                       where s.aktif and s.kelas_id = any (u.kelas_ids) group by 1) x
                cross join lateral _waktu_ujian(u.id, x.sid) t
            ) w on true
        ) t),
      'pengawasan', (
        select coalesce(json_agg(json_build_object(
                 'ruang', ru.nama, 'sesi', se.nama, 'jam_sesi', to_char(se.jam_mulai, 'HH24:MI'),
                 'peserta', a.peserta, 'hadir', a.hadir, 'mengerjakan', a.mengerjakan)
               order by se.jam_mulai, ru.kode), '[]'::json)
          from pr
          join ruang ru on ru.id = pr.ruang_id
          join sesi se on se.id = pr.sesi_id
          cross join lateral (
            select count(distinct p.siswa_id) peserta,
                   count(distinct h.siswa_id) filter (where h.status::text in ('mengerjakan', 'selesai')) hadir,
                   count(distinct h.siswa_id) filter (where h.status::text = 'mengerjakan') mengerjakan
              from peserta p
              join siswa s on s.id = p.siswa_id and s.aktif
              left join hasil_ujian h on h.siswa_id = p.siswa_id and h.ujian_id in (select id from hari)
             where p.periode_id = pr.periode_id and p.ruang_id = pr.ruang_id and p.sesi_id = pr.sesi_id
               and exists (select 1 from hari where s.kelas_id = any (hari.kelas_ids))
          ) a),
      'bank', (
        select coalesce(json_agg(t), '[]'::json) from (
          select b.id, b.kode, coalesce(b.nama, m.nama) nama, b.status::text status,
                 (select string_agg(k.nama, ', ' order by k.tingkat, k.nama) from kelas k where k.id = any (b.kelas_ids)) kelas,
                 (select count(*) from soal s where s.bank_soal_id = b.id) butir
            from bank_soal b left join mapel m on m.id = b.mapel_id
           where b.guru_id = v_guru and (v_periode is null or b.periode_id is null or b.periode_id = v_periode)
           order by coalesce(b.diubah, b.dibuat) desc nulls last
           limit 8) t),
      'wali', (
        select coalesce(json_agg(json_build_object('nama', k.nama,
                 'siswa', (select count(*) from siswa s where s.kelas_id = k.id and s.aktif)) order by k.tingkat, k.nama), '[]'::json)
          from kelas k where k.wali_guru_id = v_guru)
    )
  );
end $$;

revoke all on function dashboard_guru() from public, anon;
grant execute on function dashboard_guru() to authenticated;
