// A-CBT — editor teks soal (contenteditable) dengan gambar di Storage "soal".
// CBT_EDITOR.create(el, { html, bankId, placeholder, compact, onChange })
//   → { get(), set(html), isEmpty(), focus(), el }
// Gambar disimpan sebagai <img data-soal="<bank>/<file>"> (tanpa src). Saat tampil,
// src diisi URL bertanda tangan (bucket privat).
(() => {
  const BUCKET = "soal";
  const db = () => window.CBT_AUTH.db;
  const urlCache = new Map();

  const ALLOWED = new Set(["P", "BR", "B", "STRONG", "I", "EM", "U", "SUP", "SUB", "UL", "OL", "LI",
    "TABLE", "THEAD", "TBODY", "TR", "TD", "TH", "IMG", "SPAN"]);
  const RENAME = { DIV: "P", H1: "P", H2: "P", H3: "P", H4: "P", H5: "P", H6: "P", FONT: "SPAN" };

  // Bersihkan HTML (hasil paste Word / web) → hanya tag & atribut yang aman.
  function sanitize(html) {
    const tpl = document.createElement("template");
    tpl.innerHTML = String(html || "")
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<\/?(o|w|m|v):[^>]*>/gi, "");
    const walk = (node) => {
      [...node.childNodes].forEach((ch) => {
        if (ch.nodeType === 3) return;
        if (ch.nodeType !== 1) return ch.remove();
        let el = ch;
        const tag = RENAME[el.tagName] || el.tagName;
        if (["SCRIPT", "STYLE", "META", "LINK", "TITLE", "XML", "IFRAME", "OBJECT"].includes(el.tagName)) return el.remove();
        if (!ALLOWED.has(tag)) {
          walk(el);
          el.replaceWith(...el.childNodes);
          return;
        }
        if (tag !== el.tagName) {
          const n = document.createElement(tag);
          n.append(...el.childNodes);
          el.replaceWith(n);
          el = n;
        }
        // atribut yang boleh
        const keep = {};
        if (tag === "IMG") {
          if (el.dataset.soal) keep["data-soal"] = el.dataset.soal;
          else if (/^data:image\//.test(el.getAttribute("src") || "")) keep.src = el.getAttribute("src");
          const w = parseInt(el.getAttribute("width") || el.style.width, 10);
          if (w > 0) keep.width = String(Math.min(w, 900));
        }
        if (tag === "TD" || tag === "TH") {
          ["colspan", "rowspan"].forEach((a) => el.getAttribute(a) && (keep[a] = el.getAttribute(a)));
        }
        if (tag === "SPAN") {
          const st = el.getAttribute("style") || "";
          if (/vertical-align:\s*super/i.test(st)) return wrapAs(el, "SUP");
          if (/vertical-align:\s*sub/i.test(st)) return wrapAs(el, "SUB");
          if (/font-weight:\s*(bold|[6-9]00)/i.test(st)) return wrapAs(el, "B");
          if (/font-style:\s*italic/i.test(st)) return wrapAs(el, "I");
        }
        [...el.attributes].forEach((a) => el.removeAttribute(a.name));
        Object.entries(keep).forEach(([k, v]) => el.setAttribute(k, v));
        if (tag === "IMG" && !keep["data-soal"] && !keep.src) return el.remove();
        walk(el);
        if (tag === "SPAN") el.replaceWith(...el.childNodes);
      });
    };
    const wrapAs = (el, tag) => {
      const n = document.createElement(tag);
      n.append(...el.childNodes);
      el.replaceWith(n);
      walk(n);
    };
    walk(tpl.content);
    const div = document.createElement("div");
    div.append(tpl.content);
    return div.innerHTML.replace(/(<p>(\s|&nbsp;|<br>)*<\/p>)+$/g, "").trim();
  }

  // Gambar: kecilkan (maks 1000 px), JPEG; PNG kecil (diagram) tetap PNG.
  async function compressImage(blob) {
    const url = URL.createObjectURL(blob);
    try {
      const img = await new Promise((res, rej) => {
        const i = new Image();
        i.onload = () => res(i);
        i.onerror = () => rej(new Error("Gambar tidak bisa dibaca."));
        i.src = url;
      });
      const scale = Math.min(1, 1000 / img.naturalWidth);
      if (scale === 1 && blob.type === "image/png" && blob.size < 400000) return { blob, ext: "png" };
      const c = document.createElement("canvas");
      c.width = Math.round(img.naturalWidth * scale);
      c.height = Math.round(img.naturalHeight * scale);
      const ctx = c.getContext("2d");
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      return { blob: await new Promise((r) => c.toBlob(r, "image/jpeg", 0.85)), ext: "jpg" };
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  const rand = () => Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => b.toString(16).padStart(2, "0")).join("");

  async function uploadImage(bankId, blob) {
    const { blob: out, ext } = await compressImage(blob);
    const path = `${bankId}/${rand()}.${ext}`;
    const { error } = await db().storage.from(BUCKET).upload(path, out, { contentType: out.type, cacheControl: "31536000" });
    if (error) throw new Error(`Gagal mengunggah gambar: ${error.message}`);
    const local = URL.createObjectURL(out);
    urlCache.set(path, local);
    return path;
  }

  async function resolveImages(root) {
    const imgs = [...root.querySelectorAll("img[data-soal]")];
    const missing = [...new Set(imgs.map((i) => i.dataset.soal).filter((p) => !urlCache.has(p)))];
    if (missing.length) {
      const { data } = await db().storage.from(BUCKET).createSignedUrls(missing, 3600 * 6);
      (data || []).forEach((d) => d.signedUrl && urlCache.set(d.path, d.signedUrl));
    }
    imgs.forEach((i) => {
      const u = urlCache.get(i.dataset.soal);
      if (u && i.getAttribute("src") !== u) i.src = u;
      if (!u) i.alt = "[gambar tidak ditemukan]";
    });
  }

  const dataUrlToBlob = async (d) => (await fetch(d)).blob();

  function create(el, { html = "", bankId, placeholder = "", compact = false, onChange } = {}) {
    el.classList.add("rte", compact ? "rte-compact" : "rte-full");
    el.innerHTML = `
      <div class="rte-bar" role="toolbar">
        <button type="button" data-cmd="bold" title="Tebal (Ctrl+B)"><b>B</b></button>
        <button type="button" data-cmd="italic" title="Miring (Ctrl+I)"><i>I</i></button>
        <button type="button" data-cmd="underline" title="Garis bawah (Ctrl+U)"><u>U</u></button>
        <button type="button" data-cmd="superscript" title="Pangkat">x²</button>
        <button type="button" data-cmd="subscript" title="Indeks bawah">x₂</button>
        ${compact ? "" : `<button type="button" data-cmd="insertUnorderedList" title="Daftar">• ≡</button>
        <button type="button" data-cmd="insertOrderedList" title="Daftar bernomor">1.≡</button>
        <button type="button" data-act="table" title="Sisipkan tabel">▦</button>`}
        <button type="button" data-act="img" title="Sisipkan gambar">🖼️</button>
        <button type="button" data-cmd="removeFormat" title="Hapus format">⨯</button>
        <input type="file" accept="image/*" hidden />
      </div>
      <div class="rte-area" contenteditable="true" data-placeholder="${placeholder.replace(/"/g, "&quot;")}"></div>
      <div class="rte-status" hidden></div>`;
    const area = el.querySelector(".rte-area");
    const fileInput = el.querySelector("input[type=file]");
    const status = el.querySelector(".rte-status");
    let busy = 0;

    const changed = () => onChange?.();
    const setStatus = (t, isErr) => {
      status.hidden = !t;
      status.textContent = t || "";
      status.classList.toggle("err", Boolean(isErr));
    };

    function set(h) {
      area.innerHTML = sanitize(h);
      resolveImages(area);
    }

    async function insertImages(blobs) {
      if (!bankId) return setStatus("Simpan bank soal dulu sebelum menambah gambar.", true);
      busy++;
      setStatus("Mengunggah gambar...");
      try {
        for (const b of blobs) {
          const path = await uploadImage(bankId, b);
          area.focus();
          document.execCommand("insertHTML", false, `<img data-soal="${path}" src="${urlCache.get(path)}">`);
        }
        setStatus("");
        changed();
      } catch (err) {
        setStatus(err.message, true);
      } finally {
        busy--;
      }
    }

    // gambar data: (hasil paste) → unggah lalu ganti jadi data-soal
    async function uploadInlineData() {
      const imgs = [...area.querySelectorAll('img[src^="data:"]')].filter((i) => !i.dataset.soal);
      if (!imgs.length || !bankId) return;
      busy++;
      setStatus(`Mengunggah ${imgs.length} gambar...`);
      try {
        for (const i of imgs) {
          const path = await uploadImage(bankId, await dataUrlToBlob(i.src));
          i.dataset.soal = path;
          i.src = urlCache.get(path);
        }
        setStatus("");
        changed();
      } catch (err) {
        setStatus(err.message, true);
      } finally {
        busy--;
      }
    }

    el.querySelector(".rte-bar").addEventListener("mousedown", (e) => {
      if (e.target.closest("button")) e.preventDefault(); // jaga seleksi teks
    });
    el.querySelector(".rte-bar").addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      area.focus();
      if (b.dataset.cmd) {
        document.execCommand(b.dataset.cmd, false, null);
        changed();
      } else if (b.dataset.act === "img") fileInput.click();
      else if (b.dataset.act === "table") {
        const spec = prompt("Ukuran tabel (baris x kolom):", "3x3");
        const m = (spec || "").match(/(\d+)\s*[x×*]\s*(\d+)/i);
        if (!m) return;
        const r = Math.min(+m[1], 30);
        const c = Math.min(+m[2], 10);
        const row = `<tr>${"<td>&nbsp;</td>".repeat(c)}</tr>`;
        document.execCommand("insertHTML", false, `<table>${row.repeat(r)}</table><p><br></p>`);
        changed();
      }
    });
    fileInput.onchange = () => {
      const files = [...fileInput.files];
      fileInput.value = "";
      if (files.length) insertImages(files);
    };

    area.addEventListener("paste", (e) => {
      const cd = e.clipboardData;
      const files = [...(cd.files || [])].filter((f) => f.type.startsWith("image/"));
      const html = cd.getData("text/html");
      // salinan gambar saja (screenshot / "Copy image" dari browser) → unggah file-nya
      if (files.length && (!html || !/<(p|table|td|li|b|strong|span|div)[\s>]/i.test(html))) {
        e.preventDefault();
        insertImages(files);
        return;
      }
      e.preventDefault();
      if (html) {
        const clean = sanitize(html);
        const lostImg = /<img[^>]+src=["']?(file:|blob:|https?:)/i.test(html) && !/<img/i.test(clean);
        document.execCommand("insertHTML", false, clean);
        if (lostImg) setStatus("Sebagian gambar dari Word tidak ikut tersalin. Salin gambarnya satu per satu, atau pakai tombol 🖼️.", true);
        uploadInlineData();
      } else {
        const text = cd.getData("text/plain");
        document.execCommand("insertText", false, text);
      }
      changed();
    });
    area.addEventListener("drop", (e) => {
      const files = [...(e.dataTransfer?.files || [])].filter((f) => f.type.startsWith("image/"));
      if (!files.length) return;
      e.preventDefault();
      insertImages(files);
    });
    area.addEventListener("input", changed);

    set(html);
    return {
      el,
      area,
      get() {
        const clone = area.cloneNode(true);
        clone.querySelectorAll("img[data-soal]").forEach((i) => i.removeAttribute("src"));
        return sanitize(clone.innerHTML);
      },
      set,
      isEmpty() {
        return !area.textContent.trim() && !area.querySelector("img");
      },
      isBusy: () => busy > 0,
      // unggah gambar data: yang masih tersisa (mis. hasil drag/ketik) sebelum disimpan
      flush: () => uploadInlineData(),
      focus: () => area.focus()
    };
  }

  // Tampilkan HTML soal (read-only) dengan gambar.
  function render(el, html) {
    el.innerHTML = sanitize(html);
    return resolveImages(el);
  }

  async function removeBankImages(bankId) {
    const store = db().storage.from(BUCKET);
    const { data } = await store.list(String(bankId), { limit: 1000 });
    const paths = (data || []).map((f) => `${bankId}/${f.name}`);
    if (paths.length) await store.remove(paths);
  }

  window.CBT_EDITOR = { create, render, sanitize, removeBankImages, uploadImage };
})();
