/* CBT_UJIAN — data bersama halaman Alokasi Waktu, Pengawas, Token.
   Jam ujian: jam mulai sesi siswa + offset dari Alokasi Waktu (jam_ke & jeda). */
(() => {
  const semLabel = (p) => `${p.tahun} ${p.semester === 1 ? "Ganjil" : "Genap"}`;
  const menit = (t) => {
    const [h, m] = String(t).split(":").map(Number);
    return h * 60 + m;
  };
  const jam = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  const today = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const fmtTgl = (s) => new Date(`${s}T00:00:00`).toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

  function must({ data, error }, what) {
    if (error) throw new Error(CBT_CRUD.friendlyError(error, what));
    return data;
  }

  // periode aktif + jadwal semester ini (dengan bank soal & mapel) + master kecil
  async function loadDasar(db, { aktifSaja = true } = {}) {
    const per = must(await db.from("periode").select("*").eq("aktif", true).maybeSingle(), "periode");
    if (!per) throw new Error("Belum ada semester aktif. Atur dulu di Data Umum → Tahun Pelajaran.");
    let q = db.from("ujian").select("*, bank_soal(kode, nama, guru_id, mapel(nama)), jenis_ujian(kode, nama)").eq("periode_id", per.id).order("tanggal").order("id");
    if (aktifSaja) q = q.eq("aktif", true);
    const [ujian, kelas, sesi, ruang] = await Promise.all([
      q,
      db.from("kelas").select("id, nama, tingkat").order("tingkat").order("nama"),
      db.from("sesi").select("id, nama, jam_mulai, jam_selesai").order("jam_mulai").order("nama"),
      db.from("ruang").select("id, kode, nama").order("kode")
    ]);
    return {
      periode: per,
      ujian: must(ujian, "jadwal"),
      kelas: must(kelas, "kelas"),
      sesi: must(sesi, "sesi"),
      ruang: must(ruang, "ruang")
    };
  }

  // tanggal-tanggal yang punya jadwal; bawaan = hari ini atau tanggal terdekat sesudahnya
  function daftarTanggal(ujian) {
    const list = [...new Set(ujian.map((u) => u.tanggal))].sort();
    const t = today();
    return { list, bawaan: list.find((d) => d >= t) || list[list.length - 1] || null };
  }

  // offset (menit dari jam mulai sesi) untuk tiap jadwal di satu hari
  function hitungAlokasi(jadwalHari) {
    const grup = new Map();
    jadwalHari.forEach((u) => {
      const k = u.jam_ke || 1;
      if (!grup.has(k)) grup.set(k, []);
      grup.get(k).push(u);
    });
    const urut = [...grup.keys()].sort((a, b) => a - b);
    const hasil = new Map();
    const info = [];
    let offset = 0;
    urut.forEach((k) => {
      const isi = grup.get(k);
      const jeda = Math.max(0, ...isi.map((u) => u.jeda_menit || 0));
      offset += jeda;
      const maks = Math.max(...isi.map((u) => u.durasi_menit));
      isi.forEach((u) => hasil.set(u.id, { mulai: offset, selesai: offset + u.durasi_menit }));
      info.push({ jam_ke: k, jeda, mulai: offset, selesai: offset + maks, isi });
      offset += maks;
    });
    return { perJadwal: hasil, grup: info };
  }

  const ABJAD_TOKEN = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // tanpa O/0/I/1 yang mirip
  function buatToken(n = 6) {
    const r = new Uint32Array(n);
    crypto.getRandomValues(r);
    return [...r].map((x) => ABJAD_TOKEN[x % ABJAD_TOKEN.length]).join("");
  }

  window.CBT_UJIAN = { loadDasar, daftarTanggal, hitungAlokasi, buatToken, semLabel, menit, jam, today, fmtTgl, must };
})();
