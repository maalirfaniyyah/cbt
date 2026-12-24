/* CBT_PESERTA — data bersama halaman Atur Ruang/Sesi & Nomor Peserta.
   Nomor peserta = NISN siswa (keputusan Amed); pembagian ruang/sesi per
   semester aktif disimpan di tabel peserta (periode_id, siswa_id unik). */
(() => {
  const semLabel = (p) => `${p.tahun} ${p.semester === 1 ? "Ganjil" : "Genap"}`;
  const jam = (s) => `${String(s.jam_mulai).slice(0, 5)}–${String(s.jam_selesai).slice(0, 5)}`;

  // Supabase membatasi 1000 baris per permintaan: ambil bertahap.
  async function fetchAll(build) {
    const out = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await build().range(from, from + 999);
      if (error) throw new Error(CBT_CRUD.friendlyError(error));
      out.push(...data);
      if (data.length < 1000) return out;
    }
  }

  async function loadAll(db) {
    const { data: per, error } = await db.from("periode").select("*").eq("aktif", true).maybeSingle();
    if (error) throw new Error(CBT_CRUD.friendlyError(error));
    if (!per) throw new Error("Belum ada semester aktif. Atur dulu di Data Umum → Tahun Pelajaran.");
    const [ruang, sesi, kelas, siswa, peserta] = await Promise.all([
      fetchAll(() => db.from("ruang").select("id, kode, nama").order("kode")),
      fetchAll(() => db.from("sesi").select("id, nama, jam_mulai, jam_selesai").order("jam_mulai").order("nama")),
      fetchAll(() => db.from("kelas").select("id, nama, tingkat").order("tingkat").order("nama")),
      fetchAll(() => db.from("siswa").select("id, nisn, nis, nama, jk, kelas_id").eq("aktif", true).not("kelas_id", "is", null).order("nama")),
      fetchAll(() => db.from("peserta").select("siswa_id, ruang_id, sesi_id, urut").eq("periode_id", per.id))
    ]);
    return {
      periode: per,
      ruang,
      sesi,
      kelas,
      siswa,
      peserta: new Map(peserta.map((p) => [p.siswa_id, { periode_id: per.id, ...p }]))
    };
  }

  window.CBT_PESERTA = { loadAll, fetchAll, semLabel, jam };
})();
