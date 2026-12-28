-- 012: Jadwal ujian (Data Ujian tahap 2)
--   - Jam mulai mengikuti jam SESI siswa -> ujian.jam_mulai tidak wajib lagi
--     (nanti dipakai Alokasi Waktu bila perlu).
--   - Peserta = kelas_ids (default dari kelas sasaran bank soal).
--   - Guru boleh menjadwalkan ulangan harian dari bank soal miliknya, untuk
--     jenis ujian yang diizinkan operator (jenis_ujian.untuk_guru).

alter table jenis_ujian
  add column if not exists untuk_guru boolean not null default false;

alter table ujian
  alter column jam_mulai drop not null,
  add column if not exists kelas_ids      bigint[] not null default '{}',
  add column if not exists aktif          boolean not null default true,
  add column if not exists dibuat_guru_id bigint references guru (id),  -- null = dibuat operator
  add column if not exists dibuat         timestamptz not null default now();

create index if not exists ujian_periode_tanggal on ujian (periode_id, tanggal);

-- Guru: kelola jadwal buatannya sendiri, hanya dari bank soal miliknya,
-- kelas peserta harus termasuk kelas sasaran bank soal, jenis ujian diizinkan.
drop policy if exists guru_jadwal_sendiri on ujian;
create policy guru_jadwal_sendiri on ujian for all to authenticated
  using (peran_saya() = 'guru' and dibuat_guru_id = guru_saya())
  with check (
    peran_saya() = 'guru' and dibuat_guru_id = guru_saya()
    and exists (select 1 from bank_soal b
                where b.id = ujian.bank_soal_id and b.guru_id = guru_saya()
                  and ujian.kelas_ids <@ b.kelas_ids)
    and exists (select 1 from jenis_ujian j
                where j.id = ujian.jenis_ujian_id and j.untuk_guru));
