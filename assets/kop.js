/* CBT_KOP — profil sekolah (tabel sekolah, id = 1) + kop dokumen cetak. */
(() => {
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

  async function load(db) {
    const { data, error } = await db.from("sekolah").select("*").eq("id", 1).maybeSingle();
    if (error) throw new Error(CBT_CRUD.friendlyError(error, "profil sekolah"));
    return data || { nama: "" };
  }

  // kop surat lengkap (lebar halaman)
  function html(s, { kecil = false } = {}) {
    const kontak = [s.telepon && `Telp. ${s.telepon}`, s.email, s.website].filter(Boolean).join(" · ");
    const nomor = [s.nsm && `NSM ${s.nsm}`, s.npsn && `NPSN ${s.npsn}`].filter(Boolean).join(" · ");
    return `<div class="kop ${kecil ? "kop-kecil" : ""}">
      <div class="kop-logo">${s.logo ? `<img src="${s.logo}" alt="Logo" />` : ""}</div>
      <div class="kop-teks">
        ${s.kop_atas ? `<div class="kop-atas">${esc(s.kop_atas)}</div>` : ""}
        <div class="kop-nama">${esc(s.nama || "Nama Madrasah")}</div>
        ${!kecil && nomor ? `<div class="kop-info">${esc(nomor)}</div>` : ""}
        ${s.alamat ? `<div class="kop-info">${esc(s.alamat)}</div>` : ""}
        ${!kecil && kontak ? `<div class="kop-info">${esc(kontak)}</div>` : ""}
      </div>
      <div class="kop-logo">${s.logo_kanan ? `<img src="${s.logo_kanan}" alt="Logo" />` : ""}</div>
    </div>`;
  }

  // Kecilkan gambar ke maks `max` px (sisi terpanjang), simpan PNG (transparansi tetap) → data URL.
  async function kecilkanLogo(file, max = 240) {
    if (!/^image\//.test(file.type)) throw new Error("Bukan file gambar (pakai PNG atau JPG).");
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((res, rej) => {
        const i = new Image();
        i.onload = () => res(i);
        i.onerror = () => rej(new Error("Gambar tidak bisa dibaca."));
        i.src = url;
      });
      const sc = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement("canvas");
      c.width = Math.round(img.naturalWidth * sc);
      c.height = Math.round(img.naturalHeight * sc);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      let out = c.toDataURL("image/png");
      if (out.length > 110000) out = c.toDataURL("image/webp", 0.9);
      if (out.length > 110000) throw new Error("Logo terlalu rumit/besar. Coba gambar yang lebih sederhana.");
      return out;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  window.CBT_KOP = { load, html, kecilkanLogo, esc };
})();
