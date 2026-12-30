// A-CBT — ikon tab browser = logo madrasah dari Profile Sekolah.
// Logo diperkecil (64 px) dan disimpan di browser (localStorage) supaya halaman yang
// belum login (halaman login, ujian siswa) juga langsung memakai ikon yang sama.
// CBT_FAVICON.dari(logoDataUrl) dipanggil oleh layout.js (operator/guru) dan ujian-siswa.html.
(() => {
  const KUNCI = "cbt_favicon";
  function pasang(url) {
    if (!url) return;
    let l = document.querySelector('link[rel~="icon"]');
    if (!l) {
      l = document.createElement("link");
      l.rel = "icon";
      document.head.appendChild(l);
    }
    if (l.href !== url) l.href = url;
  }
  try { pasang(localStorage.getItem(KUNCI)); } catch (_) { /* localStorage ditolak */ }

  function kecilkan(src, ukuran = 64) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const s = Math.min(1, ukuran / Math.max(img.naturalWidth, img.naturalHeight));
          const c = document.createElement("canvas");
          c.width = Math.max(1, Math.round(img.naturalWidth * s));
          c.height = Math.max(1, Math.round(img.naturalHeight * s));
          c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL("image/png"));
        } catch (_) { resolve(src); }
      };
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }

  async function dari(logo) {
    try {
      if (!logo || !/^data:image\//.test(logo)) {
        if (logo === null) localStorage.removeItem(KUNCI); // logo dihapus di Profile Sekolah
        return;
      }
      const ico = await kecilkan(logo);
      if (!ico) return;
      pasang(ico);
      if (localStorage.getItem(KUNCI) !== ico) localStorage.setItem(KUNCI, ico);
    } catch (_) { /* tidak wajib */ }
  }

  window.CBT_FAVICON = { dari, pasang };
})();
