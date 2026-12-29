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

  // Rumus: <span class="rumus" data-tex="LaTeX"><math>…MathML…</math></span>.
  // MathML ditampilkan langsung oleh browser (tanpa pustaka, jadi jalan juga di Server Ujian
  // tanpa internet). data-tex dipakai untuk mengedit lagi.
  const MATH_NS = "http://www.w3.org/1998/Math/MathML";
  const MATH_TAGS = new Set(["math", "mrow", "mi", "mn", "mo", "mtext", "ms", "mspace", "mfrac", "msqrt", "mroot",
    "msup", "msub", "msubsup", "munder", "mover", "munderover", "mmultiscripts", "mprescripts", "none",
    "mtable", "mtr", "mtd", "mstyle", "mpadded", "mphantom", "menclose", "semantics"]);
  const MATH_ATTRS = new Set(["display", "displaystyle", "scriptlevel", "mathvariant", "stretchy", "fence", "separator",
    "lspace", "rspace", "minsize", "maxsize", "symmetric", "largeop", "movablelimits", "accent", "accentunder",
    "linethickness", "columnalign", "rowalign", "columnspacing", "rowspacing", "columnlines", "rowlines", "frame",
    "width", "height", "depth", "voffset", "notation", "form", "align"]);
  function walkMath(node) {
    [...node.childNodes].forEach((ch) => {
      if (ch.nodeType === 3) return;
      if (ch.nodeType !== 1 || ch.namespaceURI !== MATH_NS || !MATH_TAGS.has(ch.localName)) return ch.remove();
      [...ch.attributes].forEach((a) => {
        if (!MATH_ATTRS.has(a.name) || /[<>"]|javascript:|url\(/i.test(a.value)) ch.removeAttribute(a.name);
      });
      walkMath(ch);
      if (ch.localName === "semantics") ch.replaceWith(...[...ch.childNodes].slice(0, 1)); // buang anotasi
    });
  }
  const escAttr = (s) => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  function cleanRumus(el, tex) {
    const math = [...el.childNodes].find((c) => c.nodeType === 1 && c.namespaceURI === MATH_NS && c.localName === "math")
      || el.querySelector?.("math");
    const n = document.createElement("span");
    n.className = "rumus";
    if (tex) n.setAttribute("data-tex", tex);
    if (math) {
      const m = math.cloneNode(true);
      [...m.attributes].forEach((a) => a.name !== "display" && m.removeAttribute(a.name));
      walkMath(m);
      n.append(m);
    } else n.textContent = tex || el.textContent; // tanpa MathML: tampil sebagai teks
    el.replaceWith(n);
  }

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
        if (el.tagName === "SPAN" && (el.classList.contains("rumus") || el.hasAttribute("data-tex"))) return cleanRumus(el, el.getAttribute("data-tex"));
        if (el.classList?.contains("katex")) return cleanRumus(el, el.querySelector('annotation[encoding="application/x-tex"]')?.textContent);
        if (el.namespaceURI === MATH_NS) {
          // MathML tempelan dari web: bungkus jadi rumus
          if (el.localName !== "math") return el.remove();
          const tex = el.querySelector('annotation[encoding="application/x-tex"]')?.textContent;
          const w = document.createElement("span");
          el.replaceWith(w);
          w.append(el);
          return cleanRumus(w, tex);
        }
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

  // ------------------------------------------------------------------ rumus (KaTeX → MathML)
  // KaTeX hanya dipakai saat MENULIS rumus (online). Yang disimpan MathML, jadi tampilan tidak perlu KaTeX.
  const KATEX_URL = "https://cdn.jsdelivr.net/npm/katex@0.16.22/dist/katex.min.js";
  let katexPromise = null;
  const loadKatex = () => (katexPromise ||= new Promise((resolve, reject) => {
    if (window.katex) return resolve(window.katex);
    const s = document.createElement("script");
    s.src = KATEX_URL;
    s.onload = () => (window.katex ? resolve(window.katex) : reject(new Error("Modul rumus tidak termuat.")));
    s.onerror = () => { katexPromise = null; reject(new Error("Gagal memuat modul rumus. Periksa koneksi internet.")); };
    document.head.appendChild(s);
  }));
  // LaTeX → <math> (melempar galat bila rumus salah). Pecahan dibuat ukuran penuh agar mudah dibaca.
  function texToMath(tex) {
    const out = window.katex.renderToString(`\\displaystyle ${tex}`, { output: "mathml", throwOnError: true, strict: false, trust: false, maxSize: 20, maxExpand: 500 });
    const m = out.match(/<math[\s\S]*<\/math>/);
    if (!m) throw new Error("Rumus tidak bisa dibuat.");
    return m[0];
  }
  const rumusHtml = (tex) => sanitize(`<span class="rumus" data-tex="${escAttr(tex)}">${texToMath(tex)}</span>`);

  // Tombol siap pakai. □ = isian (Tab = loncat ke □ berikutnya).
  const PALET = [
    ["Dasar", [
      ["\\frac{□}{□}", "Pecahan"], ["□^{□}", "Pangkat"], ["□_{□}", "Indeks bawah"], ["\\sqrt{□}", "Akar"], ["\\sqrt[□]{□}", "Akar pangkat n"],
      ["□\\frac{□}{□}", "Pecahan campuran"], ["\\left(□\\right)", "Kurung"], ["\\left[□\\right]", "Kurung siku"], ["\\left|□\\right|", "Nilai mutlak"],
      ["□^{\\circ}", "Derajat"], ["\\%", "Persen"], ["\\overline{□}", "Garis atas"], ["\\vec{□}", "Vektor"], ["\\log_{□}{□}", "Logaritma"],
      ["\\sin □", "sin"], ["\\cos □", "cos"], ["\\tan □", "tan"], ["\\text{□}", "Teks biasa"]
    ]],
    ["Simbol", [
      ["\\times", "kali"], ["\\div", "bagi"], ["\\pm", "plus minus"], ["\\cdot", "titik kali"], ["=", "sama dengan"], ["\\neq", "tidak sama"],
      ["\\approx", "kira-kira"], ["<", "kurang dari"], [">", "lebih dari"], ["\\leq", "kurang dari sama dengan"], ["\\geq", "lebih dari sama dengan"],
      ["\\infty", "tak hingga"], ["\\angle", "sudut"], ["\\triangle", "segitiga"], ["\\parallel", "sejajar"], ["\\perp", "tegak lurus"], ["\\cong", "kongruen"], ["\\sim", "sebangun"],
      ["\\rightarrow", "panah"], ["\\Rightarrow", "maka"], ["\\Leftrightarrow", "jika dan hanya jika"], ["\\in", "anggota"], ["\\notin", "bukan anggota"],
      ["\\subset", "himpunan bagian"], ["\\cup", "gabungan"], ["\\cap", "irisan"], ["\\emptyset", "himpunan kosong"], ["\\therefore", "jadi"],
      ["\\forall", "untuk setiap"], ["\\exists", "ada"], ["\\neg", "negasi"], ["\\wedge", "dan"], ["\\vee", "atau"]
    ]],
    ["Yunani", "alpha beta gamma delta epsilon theta lambda mu pi rho sigma tau phi omega Delta Sigma Omega".split(" ").map((g) => [`\\${g}`, g])],
    ["Kalkulus", [
      ["\\lim_{x \\to □} □", "Limit"], ["\\lim_{x \\to \\infty} □", "Limit tak hingga"], ["\\frac{d}{dx}□", "Turunan"], ["f'(x)", "f aksen"],
      ["\\int □ \\, dx", "Integral"], ["\\int_{□}^{□} □ \\, dx", "Integral tentu"], ["\\sum_{i=1}^{n} □", "Sigma"], ["\\left[ □ \\right]_{□}^{□}", "Batas integral"]
    ]],
    ["Matriks & lain", [
      ["\\begin{pmatrix} □ & □ \\\\ □ & □ \\end{pmatrix}", "Matriks 2×2"], ["\\begin{pmatrix} □ & □ & □ \\\\ □ & □ & □ \\\\ □ & □ & □ \\end{pmatrix}", "Matriks 3×3"],
      ["\\begin{vmatrix} □ & □ \\\\ □ & □ \\end{vmatrix}", "Determinan"], ["\\begin{pmatrix} □ \\\\ □ \\end{pmatrix}", "Vektor kolom"],
      ["\\begin{cases} □ \\\\ □ \\end{cases}", "Sistem persamaan"], ["\\binom{□}{□}", "Kombinasi"], ["{}^{□}C_{□}", "nCr"], ["{}^{□}P_{□}", "nPr"],
      ["□!", "Faktorial"], ["\\overset{□}{\\rightarrow}", "Panah berlabel"], ["\\overline{AB}", "Ruas garis"], ["\\text{H}_2\\text{O}", "Rumus kimia (contoh)"]
    ]]
  ];

  // □ → \square, kecuali di dalam \text{…} (di sana tetap huruf □)
  const kotak = (t) => t.replace(/\\text\{[^}]*\}|□/g, (m) => (m === "□" ? "\\square" : m));
  let rumusModal = null;
  // Buka jendela rumus. Hasil: { tex } (simpan), { hapus: true }, atau null (batal).
  function bukaRumus(texAwal = "") {
    return new Promise(async (resolve) => {
      try { await loadKatex(); } catch (err) { alert(err.message); return resolve(null); }
      const crud = window.CBT_CRUD;
      rumusModal ||= crud.createModal();
      const m = rumusModal;
      m.el.querySelector(".modal").classList.add("modal-wide");
      m.head.textContent = texAwal ? "Ubah Rumus" : "Sisipkan Rumus";
      const tombol = (t) => {
        let isi;
        try { isi = texToMath(kotak(t)); } catch (_) { isi = t; }
        return isi;
      };
      m.body.innerHTML = `
        <div class="rm-tabs">${PALET.map(([n], i) => `<button type="button" class="rm-tab${i ? "" : " on"}" data-tab="${i}">${n}</button>`).join("")}</div>
        ${PALET.map(([, isi], i) => `<div class="rm-palet" data-palet="${i}"${i ? " hidden" : ""}>${isi.map(([t, judul]) => `<button type="button" title="${escAttr(judul)}" data-tex="${escAttr(t)}">${tombol(t)}</button>`).join("")}</div>`).join("")}
        <label class="rm-lbl">Kode rumus <span class="note">(klik tombol di atas, lalu ganti tanda □ — tombol Tab loncat ke □ berikutnya)</span></label>
        <textarea class="rm-tex" rows="3" spellcheck="false" placeholder="contoh: x^2 + \\frac{1}{2}"></textarea>
        <div class="rm-lbl">Pratinjau</div>
        <div class="rm-prev soal-html"></div>
        <div class="rm-err"></div>`;
      m.foot.innerHTML = `
        ${texAwal ? `<button type="button" class="btn btn-ghost" data-act="hapus" style="margin-right:auto;color:#b91c1c">Hapus rumus</button>` : ""}
        <button type="button" class="btn btn-ghost" data-act="batal">Batal</button>
        <button type="button" class="btn btn-primary" data-act="ok">${texAwal ? "Simpan" : "Sisipkan"}</button>`;
      const ta = m.body.querySelector(".rm-tex");
      const prev = m.body.querySelector(".rm-prev");
      const err = m.body.querySelector(".rm-err");
      const ok = m.foot.querySelector('[data-act="ok"]');
      let selesai = false;
      const tutup = (hasil) => {
        if (selesai) return;
        selesai = true;
        obs.disconnect();
        m.close();
        resolve(hasil);
      };
      // tutup lewat Esc / klik luar = batal
      const obs = new MutationObserver(() => !m.el.classList.contains("open") && tutup(null));
      const pratinjau = () => {
        const t = ta.value.trim();
        if (!t) { prev.innerHTML = `<span class="note">Rumus tampil di sini.</span>`; err.textContent = ""; ok.disabled = true; return; }
        try {
          prev.innerHTML = rumusHtml(kotak(t));
          err.textContent = t.includes("□") ? "Masih ada tanda □ yang belum diisi." : "";
          ok.disabled = false;
        } catch (e) {
          err.textContent = "Rumus belum lengkap / salah: " + String(e.message || e).replace(/^KaTeX parse error:\s*/, "");
          ok.disabled = true;
        }
      };
      const pilihKotak = (dari = 0) => {
        let i = ta.value.indexOf("□", dari);
        if (i < 0) i = ta.value.indexOf("□");
        if (i >= 0) ta.setSelectionRange(i, i + 1);
        return i >= 0;
      };
      m.body.querySelectorAll(".rm-tab").forEach((b) => (b.onclick = () => {
        m.body.querySelectorAll(".rm-tab").forEach((x) => x.classList.toggle("on", x === b));
        m.body.querySelectorAll(".rm-palet").forEach((p) => (p.hidden = p.dataset.palet !== b.dataset.tab));
      }));
      m.body.querySelectorAll(".rm-palet button").forEach((b) => {
        b.onmousedown = (e) => e.preventDefault();
        b.onclick = () => {
          const t = b.dataset.tex;
          const [a, z] = [ta.selectionStart, ta.selectionEnd];
          const sisip = /^\\[a-zA-Z]+$/.test(t) ? `${t} ` : t;
          ta.focus();
          ta.setRangeText(sisip, a, z, "end");
          if (sisip.includes("□")) pilihKotak(a);
          pratinjau();
        };
      });
      ta.oninput = pratinjau;
      ta.onkeydown = (e) => {
        if (e.key === "Tab" && ta.value.includes("□")) { e.preventDefault(); pilihKotak(ta.selectionEnd); }
        else if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !ok.disabled) ok.click();
      };
      ok.onclick = () => tutup({ tex: kotak(ta.value.trim()) });
      m.foot.querySelector('[data-act="batal"]').onclick = () => tutup(null);
      const hb = m.foot.querySelector('[data-act="hapus"]');
      if (hb) hb.onclick = () => tutup({ hapus: true });
      ta.value = texAwal.replace(/\\square/g, "□");
      pratinjau();
      m.open();
      obs.observe(m.el, { attributes: true, attributeFilter: ["class"] });
      setTimeout(() => ta.focus(), 50);
    });
  }
  // rumus di editor tidak bisa diketik langsung; klik = ubah
  const kunciRumus = (root) => root.querySelectorAll(".rumus").forEach((r) => {
    r.contentEditable = "false";
    r.title = "Klik untuk mengubah rumus";
  });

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
        <button type="button" data-act="math" title="Sisipkan rumus matematika" class="rte-math">∑ Rumus</button>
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
      kunciRumus(area);
      resolveImages(area);
    }

    // ---- rumus: sisipkan di posisi kursor, atau klik rumus yang ada untuk mengubah
    let simpanPosisi = null;
    const ingatPosisi = () => {
      const sel = getSelection();
      simpanPosisi = sel.rangeCount && area.contains(sel.getRangeAt(0).commonAncestorContainer) ? sel.getRangeAt(0).cloneRange() : null;
    };
    async function sisipRumus() {
      ingatPosisi();
      const hasil = await bukaRumus("");
      if (!hasil?.tex) return;
      area.focus();
      const sel = getSelection();
      sel.removeAllRanges();
      if (simpanPosisi) sel.addRange(simpanPosisi);
      else { const r = document.createRange(); r.selectNodeContents(area); r.collapse(false); sel.addRange(r); }
      document.execCommand("insertHTML", false, `${rumusHtml(hasil.tex)}&nbsp;`);
      kunciRumus(area);
      changed();
    }
    async function ubahRumus(span) {
      const hasil = await bukaRumus(span.getAttribute("data-tex") || "");
      if (!hasil) return;
      if (hasil.hapus) span.remove();
      else {
        const t = document.createElement("template");
        t.innerHTML = rumusHtml(hasil.tex);
        span.replaceWith(t.content);
        kunciRumus(area);
      }
      changed();
    }
    area.addEventListener("click", (e) => {
      const r = e.target.closest?.(".rumus") || (e.target.namespaceURI === MATH_NS ? e.target.closest(".rumus") : null);
      if (r && area.contains(r)) { e.preventDefault(); ubahRumus(r); }
    });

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
      else if (b.dataset.act === "math") sisipRumus();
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
    area.addEventListener("input", () => { kunciRumus(area); changed(); });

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

  window.CBT_EDITOR = { create, render, sanitize, removeBankImages, uploadImage, loadKatex, rumusHtml, bukaRumus };
})();
