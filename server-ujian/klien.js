// Pengganti supabase-client.js di Server Ujian: halaman ujian-siswa.html yang
// sama memanggil db.rpc(...) dan db.functions.invoke(...), tetapi ke laptop
// Server Ujian (bukan ke internet).
(() => {
  async function panggil(url, body) {
    try {
      const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
      const d = await r.json().catch(() => null);
      if (!r.ok) return { data: null, error: { message: d?.message || `HTTP ${r.status}` } };
      return { data: d, error: null };
    } catch (e) {
      return { data: null, error: { message: "Tidak terhubung ke Server Ujian." } };
    }
  }
  window.CBT_AUTH = {
    lokal: true,
    db: {
      rpc: (fn, args) => panggil(`/rpc/${fn}`, args),
      functions: { invoke: (name, opt = {}) => panggil(`/fn/${name}`, opt.body) }
    }
  };
})();
