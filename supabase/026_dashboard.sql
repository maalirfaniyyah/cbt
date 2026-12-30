-- =====================================================================
-- 026 — Data Dashboard operator (pengganti data contoh), dipanggil berkala
-- dashboard_operator() →
--   stats : jumlah ruang, sesi, bank soal (siap/total), siswa aktif,
--           jadwal hari ini, token jadwal hari ini
--   ruang : per ruang + sesi yang dipakai ujian hari ini:
--           pengawas, peserta, hadir (sudah mulai mengerjakan), sedang
--           mengerjakan, selesai, sedang login, jam, status
--           (Belum mulai / Berlangsung / Selesai), lokal (Server Ujian)
--   harian: jumlah jadwal guru (ulangan harian) hari ini
-- Hanya operator. Tidak mengubah data.
-- =====================================================================

create or replace function dashboard_operator() returns json
language plpgsql stable security definer set search_path = public as $$
declare
  v_hari date := (now() at time zone 'Asia/Jakarta')::date;
  v_periode bigint := (select id from periode where aktif order by id desc limit 1);
begin
  if coalesce(peran_saya()::text, '') <> 'operator' then
    raise exception 'Hanya operator' using errcode = '42501';
  end if;

  return json_build_object(
    'sekarang', now(),
    'tanggal', v_hari,
    'stats', json_build_object(
      'ruang', (select count(*) from ruang),
      'sesi', (select count(*) from sesi),
      'bank', (select count(*) from bank_soal where v_periode is null or periode_id is null or periode_id = v_periode),
      'bank_siap', (select count(*) from bank_soal where status::text = 'siap' and (v_periode is null or periode_id is null or periode_id = v_periode)),
      'siswa', (select count(*) from siswa where aktif),
      'jadwal', (select count(*) from ujian where tanggal = v_hari and aktif),
      'token', (select coalesce(json_agg(distinct u.token), '[]'::json) from ujian u
                 where u.tanggal = v_hari and u.aktif and u.pakai_token and u.token is not null)),
    'harian', (select count(*) from ujian where tanggal = v_hari and aktif and dibuat_guru_id is not null),
    'ruang', (
      with uj as (                              -- jadwal operator hari ini
        select u.* from ujian u
         where u.tanggal = v_hari and u.aktif and u.dibuat_guru_id is null
      ),
      ps as (                                   -- peserta yang punya ujian hari ini
        select p.ruang_id, p.sesi_id, p.siswa_id
          from peserta p join siswa s on s.id = p.siswa_id and s.aktif
         where p.periode_id = coalesce(v_periode, p.periode_id)
           and exists (select 1 from uj where s.kelas_id = any (uj.kelas_ids) and uj.periode_id = p.periode_id)
      ),
      w as (                                    -- jendela waktu per ruang+sesi (satu siswa contoh per kelas)
        select x.ruang_id, x.sesi_id, min(t.mulai) mulai, max(t.akhir) akhir, bool_or(uj.lokal) lokal
          from (select ps.ruang_id, ps.sesi_id, s.kelas_id, min(ps.siswa_id) siswa_id
                  from ps join siswa s on s.id = ps.siswa_id group by 1, 2, 3) x
          join uj on x.kelas_id = any (uj.kelas_ids)
          cross join lateral _waktu_ujian(uj.id, x.siswa_id) t
         group by 1, 2
      )
      select coalesce(json_agg(json_build_object(
               'ruang', ru.nama, 'ruang_kode', ru.kode, 'sesi', se.nama,
               'jam_mulai', w.mulai, 'jam_akhir', w.akhir, 'lokal', coalesce(w.lokal, false),
               'pengawas', (select string_agg(g.nama, ', ') from pengawas_ruang pr join guru g on g.id = pr.guru_id
                             where pr.periode_id = v_periode and pr.tanggal = v_hari
                               and pr.ruang_id = ru.id and pr.sesi_id = se.id),
               'peserta', a.peserta, 'hadir', a.hadir, 'mengerjakan', a.mengerjakan, 'selesai', a.selesai, 'login', a.login,
               'status', case
                           when a.mengerjakan > 0 then 'berlangsung'
                           when w.mulai is null then 'belum_diatur'
                           when now() < w.mulai then 'belum'
                           when now() <= w.akhir then 'berlangsung'
                           else 'selesai' end)
             order by se.jam_mulai, ru.kode), '[]'::json)
        from (
          select ps.ruang_id, ps.sesi_id,
                 count(distinct ps.siswa_id) peserta,
                 count(distinct h.siswa_id) filter (where h.status::text in ('mengerjakan', 'selesai')) hadir,
                 count(distinct h.siswa_id) filter (where h.status::text = 'mengerjakan') mengerjakan,
                 count(distinct ps.siswa_id) filter (where not exists (
                   select 1 from uj join siswa s2 on s2.id = ps.siswa_id and s2.kelas_id = any (uj.kelas_ids)
                    where not exists (select 1 from hasil_ujian h2 where h2.ujian_id = uj.id and h2.siswa_id = ps.siswa_id
                                        and h2.status::text = 'selesai'))) selesai,
                 count(distinct ss.siswa_id) login
            from ps
            left join hasil_ujian h on h.siswa_id = ps.siswa_id and h.ujian_id in (select id from uj)
            left join siswa_sesi ss on ss.siswa_id = ps.siswa_id and ss.terakhir > now() - interval '12 hours'
           group by 1, 2
        ) a
        join ruang ru on ru.id = a.ruang_id
        join sesi se on se.id = a.sesi_id
        left join w on w.ruang_id = a.ruang_id and w.sesi_id = a.sesi_id
    )
  );
end $$;

revoke all on function dashboard_operator() from public, anon;
grant execute on function dashboard_operator() to authenticated;
