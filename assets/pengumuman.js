// A-CBT — popup pengumuman baru untuk operator & guru (dimuat oleh layout.js).
// Pengumuman yang belum pernah dilihat di perangkat ini tampil sekali sebagai
// popup; setelah ditutup tidak muncul lagi. Semua pengumuman ada di menu Pengumuman.
(() => {
  const db = window.CBT_AUTH?.db;
  const L = window.CBT_LAYOUT;
  if (!db || !L || !["operator", "guru"].includes(L.role)) return;

  const ident = window.CBT_AUTH.readIdentity?.() || {};
  const KEY = `cbt_pgm_dibaca:${ident.email || L.userId || "x"}`;
  const baca = () => { try { return new Set(JSON.parse(localStorage.getItem(KEY) || "[]")); } catch (_) { return new Set(); } };
  function tandaiDibaca(ids) {
    const s = baca();
    ids.forEach((id) => s.add(id));
    localStorage.setItem(KEY, JSON.stringify([...s].slice(-500)));
  }
  window.CBT_PENGUMUMAN = { tandaiDibaca };

  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const isiHtml = (t) => esc(t).replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"]/g, (u) => `<a href="${u}" target="_blank" rel="noopener">${u}</a>`);

  db.rpc("pengumuman_daftar").then(({ data, error }) => {
    if (error || !Array.isArray(data)) return;
    // membuka halaman Pengumuman = semua sudah dibaca
    if (location.pathname.toLowerCase().startsWith("/pengumuman")) return tandaiDibaca(data.map((r) => r.id));
    const sudah = baca();
    const baru = data.filter((r) => !r.milik && !r.kedaluwarsa && !sudah.has(r.id));
    if (!baru.length) return;
    tampil(baru);
  }, () => {});

  function tampil(list) {
    const css = document.createElement("style");
    css.textContent = `
      .pgp-bg { position: fixed; inset: 0; background: rgba(15, 23, 42, .45); z-index: 2000; display: flex; align-items: center; justify-content: center; padding: 16px; }
      .pgp { background: var(--surface, #fff); color: var(--text, #0f172a); border-radius: 18px; width: min(560px, 100%); max-height: 85vh; display: flex; flex-direction: column; box-shadow: 0 20px 50px rgba(0,0,0,.25); }
      .pgp-h { padding: 16px 20px 10px; font-weight: 800; font-size: 1.05rem; display: flex; gap: 8px; align-items: center; }
      .pgp-b { padding: 0 20px; overflow: auto; display: grid; gap: 10px; }
      .pgp-i { border: 1px solid var(--border, #e2e8f0); border-radius: 12px; padding: 12px 14px; }
      .pgp-i.penting { border-color: #f59e0b; box-shadow: inset 4px 0 0 #f59e0b; }
      .pgp-i h4 { margin: 0 0 6px; font-size: .95rem; }
      .pgp-i div { white-space: pre-wrap; font-size: .88rem; line-height: 1.55; overflow-wrap: anywhere; }
      .pgp-i small { display: block; margin-top: 6px; color: var(--text-muted, #64748b); font-size: .75rem; }
      .pgp-f { padding: 14px 20px 16px; display: flex; gap: 8px; justify-content: flex-end; flex-wrap: wrap; }`;
    document.head.appendChild(css);
    const maks = 5;
    const bg = document.createElement("div");
    bg.className = "pgp-bg";
    bg.innerHTML = `<div class="pgp" role="dialog" aria-modal="true" aria-label="Pengumuman baru">
        <div class="pgp-h">📢 Pengumuman baru${list.length > 1 ? ` (${list.length})` : ""}</div>
        <div class="pgp-b">${list.slice(0, maks).map((r) => `
          <div class="pgp-i ${r.penting ? "penting" : ""}">
            <h4>${r.penting ? "📌 " : ""}${esc(r.judul)}</h4>
            <div>${isiHtml(r.isi.length > 600 ? r.isi.slice(0, 600) + "…" : r.isi)}</div>
            <small>✍ ${esc(r.pembuat || "-")} · ${esc(new Date(r.dibuat).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" }))}</small>
          </div>`).join("")}
          ${list.length > maks ? `<div class="pgp-i"><small>+${list.length - maks} pengumuman lain di menu Pengumuman.</small></div>` : ""}
        </div>
        <div class="pgp-f">
          <a class="btn btn-ghost" href="/pengumuman.html">Lihat semua</a>
          <button type="button" class="btn btn-solid">Tutup</button>
        </div>
      </div>`;
    const tutup = () => { tandaiDibaca(list.map((r) => r.id)); bg.remove(); };
    bg.querySelector("button").onclick = tutup;
    bg.querySelector("a").onclick = () => tandaiDibaca(list.map((r) => r.id));
    bg.addEventListener("click", (e) => { if (e.target === bg) tutup(); });
    document.addEventListener("keydown", function esc_(e) { if (e.key === "Escape") { tutup(); document.removeEventListener("keydown", esc_); } });
    document.body.appendChild(bg);
    bg.querySelector("button").focus();
  }
})();
