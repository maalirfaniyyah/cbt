// A-CBT — foto guru di Supabase Storage (bucket privat "foto-guru").
// Path file: <guru_id>/<waktu>.jpg, disimpan di kolom guru.foto.
// Butuh: supabase-client.js (CBT_AUTH) + crud.js (CBT_CRUD).
(() => {
  const BUCKET = "foto-guru";
  const W = 300;
  const H = 400;
  const db = () => window.CBT_AUTH.db;
  const urlCache = new Map();

  const initials = (nama) =>
    String(nama || "?")
      .replace(/,.*$/, "")
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0])
      .join("")
      .toUpperCase();

  // Potong tengah ke rasio 3:4, kecilkan ke 300×400, simpan JPEG (±30 KB).
  async function compress(file) {
    if (!/^image\//.test(file.type) && !/\.(jpe?g|png|webp|heic)$/i.test(file.name)) {
      throw new Error("Bukan file gambar.");
    }
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const i = new Image();
        i.onload = () => resolve(i);
        i.onerror = () =>
          reject(new Error(/heic/i.test(file.name) ? "Format HEIC belum didukung, ubah ke JPG dulu." : "Gambar tidak bisa dibaca."));
        i.src = url;
      });
      const scale = Math.max(W / img.naturalWidth, H / img.naturalHeight);
      const sw = W / scale;
      const sh = H / scale;
      const canvas = document.createElement("canvas");
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, W, H);
      ctx.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, 0, 0, W, H);
      return await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function signedUrls(paths) {
    const missing = [...new Set(paths.filter((p) => p && !urlCache.has(p)))];
    if (missing.length) {
      const { data, error } = await db().storage.from(BUCKET).createSignedUrls(missing, 3600);
      if (!error) (data || []).forEach((d) => d.signedUrl && urlCache.set(d.path, d.signedUrl));
    }
    return paths.map((p) => urlCache.get(p) || null);
  }

  function avatarHtml(row, cls = "") {
    return `<span class="avatar ${cls}" ${row.foto ? `data-foto="${CBT_CRUD.esc(row.foto)}"` : ""}>${CBT_CRUD.esc(initials(row.nama))}</span>`;
  }

  // Isi semua .avatar[data-foto] di dalam container dengan fotonya.
  async function fill(container) {
    const els = [...container.querySelectorAll(".avatar[data-foto]")];
    if (!els.length) return;
    const urls = await signedUrls(els.map((el) => el.dataset.foto));
    els.forEach((el, i) => {
      if (!urls[i]) return;
      el.style.backgroundImage = `url("${urls[i]}")`;
      el.classList.add("has-foto");
    });
  }

  // self = true: guru mengganti foto miliknya sendiri (lewat fungsi set_foto_saya).
  async function upload(guru, blob, { self = false } = {}) {
    const path = `${guru.id}/${Date.now()}.jpg`;
    const oldPath = guru.foto;
    const store = db().storage.from(BUCKET);
    const { error: upErr } = await store.upload(path, blob, { contentType: "image/jpeg", cacheControl: "3600" });
    if (upErr) throw new Error(`Gagal mengunggah foto: ${upErr.message}`);
    const { error } = self
      ? await db().rpc("set_foto_saya", { p_path: path })
      : await db().from("guru").update({ foto: path }).eq("id", guru.id);
    if (error) {
      await store.remove([path]);
      throw new Error(CBT_CRUD.friendlyError(error, "foto"));
    }
    if (oldPath && oldPath !== path) await store.remove([oldPath]);
    guru.foto = path;
    return path;
  }

  async function removeFoto(guru, { self = false } = {}) {
    if (!guru.foto) return;
    const oldPath = guru.foto;
    const { error } = self
      ? await db().rpc("set_foto_saya", { p_path: null })
      : await db().from("guru").update({ foto: null }).eq("id", guru.id);
    if (error) throw new Error(CBT_CRUD.friendlyError(error, "foto"));
    await db().storage.from(BUCKET).remove([oldPath]);
    guru.foto = null;
  }

  // Jendela ganti foto satu guru.
  function openEditor(guru, { self = false, onDone } = {}) {
    const { createModal, toast, confirmDialog, esc } = CBT_CRUD;
    const m = createModal();
    let blob = null;
    let previewUrl = null;
    const dispose = () => {
      m.close();
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setTimeout(() => m.el.remove(), 300);
    };

    m.head.textContent = self ? "Ganti foto saya" : `Foto ${guru.nama}`;
    m.body.innerHTML = `
      <div class="foto-edit">
        ${avatarHtml(guru, "avatar-lg")}
        <div class="foto-buttons">
          <label class="btn btn-ghost" style="cursor:pointer">📷 Pilih foto
            <input type="file" accept="image/*" hidden />
          </label>
          ${guru.foto ? `<button type="button" class="btn btn-sm btn-icon-del" data-act="del">Hapus foto</button>` : ""}
          <small class="note">Foto otomatis dipotong tegak 3×4 dan dikecilkan. Pakai foto formal wajah menghadap depan.</small>
        </div>
      </div>
      <div class="form-error" role="alert"></div>`;
    m.foot.innerHTML = `
      <button type="button" class="btn btn-ghost" data-act="cancel">Batal</button>
      <button type="button" class="btn btn-solid" data-act="save" disabled>Simpan Foto</button>`;
    m.open();
    fill(m.body);

    const av = m.body.querySelector(".avatar");
    const err = m.body.querySelector(".form-error");
    const saveBtn = m.foot.querySelector('[data-act="save"]');
    const showErr = (t) => {
      err.textContent = t;
      err.classList.toggle("show", Boolean(t));
    };

    m.body.querySelector("input[type=file]").onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      showErr("");
      try {
        blob = await compress(file);
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        previewUrl = URL.createObjectURL(blob);
        av.style.backgroundImage = `url("${previewUrl}")`;
        av.classList.add("has-foto");
        saveBtn.disabled = false;
      } catch (ex) {
        showErr(ex.message);
      }
    };
    m.foot.querySelector('[data-act="cancel"]').onclick = dispose;
    saveBtn.onclick = async () => {
      saveBtn.disabled = true;
      saveBtn.textContent = "Mengunggah...";
      try {
        await upload(guru, blob, { self });
        toast("Foto disimpan.");
        dispose();
        onDone?.();
      } catch (ex) {
        showErr(ex.message);
        saveBtn.disabled = false;
        saveBtn.textContent = "Simpan Foto";
      }
    };
    m.body.querySelector('[data-act="del"]')?.addEventListener("click", async () => {
      dispose();
      const ok = await confirmDialog({
        title: "Hapus foto?",
        message: `Foto <b>${esc(guru.nama)}</b> akan dihapus.`,
        okText: "Hapus Foto"
      });
      if (!ok) return;
      try {
        await removeFoto(guru, { self });
        toast("Foto dihapus.");
        onDone?.();
      } catch (ex) {
        toast(ex.message, true);
      }
    });
  }

  window.CBT_FOTO = { compress, upload, removeFoto, signedUrls, avatarHtml, fill, openEditor, initials };
})();
