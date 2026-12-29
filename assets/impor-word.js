// A-CBT — impor soal dari Word (.docx) — dipakai oleh impor-soal.js.
// Format "bernomor biasa" (keputusan Amed 2026-12-29), seperti naskah soal kertas:
//
//   PILIHAN GANDA                 ← judul bagian = jenis soal berikutnya
//   1. Pertanyaan ...             ← soal baru (nomor diketik atau penomoran otomatis Word)
//   A. pilihan  B. pilihan ...    ← pilihan jawaban (satu baris per pilihan, atau sebaris dipisah Tab)
//   Kunci: B                      ← kunci jawaban (menutup soal)
//
// Gambar di soal/pilihan ikut (diunggah saat disimpan). Tebal, miring, garis bawah,
// pangkat, indeks, dan tabel tetap. Rumus Equation Word dibuat ulang menjadi rumus (MathML).
// File .docx dibaca langsung (JSZip), termasuk penomoran otomatis Word.
(() => {
  const JSZIP_URL = "https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js";
  let zipPromise = null;
  const loadZip = () => (zipPromise ||= new Promise((resolve, reject) => {
    if (window.JSZip) return resolve(window.JSZip);
    const s = document.createElement("script");
    s.src = JSZIP_URL;
    s.onload = () => resolve(window.JSZip);
    s.onerror = () => { zipPromise = null; reject(new Error("Gagal memuat modul Word. Periksa koneksi internet.")); };
    document.head.appendChild(s);
  }));

  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const kids = (el, name) => [...(el?.childNodes || [])].filter((c) => c.nodeType === 1 && (!name || c.localName === name));
  const kid = (el, name) => kids(el, name)[0] || null;
  const attr = (el, name) => (el ? el.getAttribute(`w:${name}`) ?? el.getAttribute(`m:${name}`) ?? el.getAttribute(name) : null);
  const deep = (el, name) => (el ? [...el.getElementsByTagName("*")].filter((c) => c.localName === name) : []);
  const onOff = (el) => el && !["0", "false", "none"].includes(String(attr(el, "val") ?? "true").toLowerCase());

  // ---------------------------------------------------------------- penomoran otomatis Word
  const ROMAN = [[1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
  const roman = (n) => ROMAN.reduce((s, [v, r]) => { while (n >= v) { s += r; n -= v; } return s; }, "");
  const letter = (n) => { let s = ""; while (n > 0) { n--; s = String.fromCharCode(65 + (n % 26)) + s; n = Math.floor(n / 26); } return s; };
  function fmtNum(n, fmt) {
    switch (fmt) {
      case "upperLetter": return letter(n);
      case "lowerLetter": return letter(n).toLowerCase();
      case "upperRoman": return roman(n);
      case "lowerRoman": return roman(n).toLowerCase();
      case "bullet": case "none": return null;
      default: return String(n);
    }
  }
  function numberingOf(numXml, stylesXml) {
    const abs = new Map(), nums = new Map(), styleNum = new Map();
    if (numXml) {
      kids(numXml.documentElement, "abstractNum").forEach((a) => {
        const lv = new Map();
        kids(a, "lvl").forEach((l) => lv.set(Number(attr(l, "ilvl")), {
          start: Number(attr(kid(l, "start"), "val") ?? 1), fmt: attr(kid(l, "numFmt"), "val") || "decimal", text: attr(kid(l, "lvlText"), "val") ?? "%1."
        }));
        abs.set(attr(a, "abstractNumId"), lv);
      });
      kids(numXml.documentElement, "num").forEach((n) => {
        const over = new Map();
        kids(n, "lvlOverride").forEach((o) => { const s = kid(o, "startOverride"); if (s) over.set(Number(attr(o, "ilvl")), Number(attr(s, "val"))); });
        nums.set(attr(n, "numId"), { abs: attr(kid(n, "abstractNumId"), "val"), over });
      });
    }
    if (stylesXml) {
      const st = new Map(kids(stylesXml.documentElement, "style").map((s) => [attr(s, "styleId"), s]));
      const cari = (id, depth = 0) => {
        const s = st.get(id);
        if (!s || depth > 5) return null;
        const np = kid(kid(s, "pPr"), "numPr");
        if (np && kid(np, "numId")) return { numId: attr(kid(np, "numId"), "val"), ilvl: Number(attr(kid(np, "ilvl"), "val") ?? 0) };
        const b = attr(kid(s, "basedOn"), "val");
        return b ? cari(b, depth + 1) : null;
      };
      st.forEach((_, id) => { const r = cari(id); if (r) styleNum.set(id, r); });
    }
    const counter = new Map(); // numId -> [hitungan per level]
    return (pPr) => {
      let numId = null, ilvl = 0;
      const np = kid(pPr, "numPr");
      if (np && kid(np, "numId")) { numId = attr(kid(np, "numId"), "val"); ilvl = Number(attr(kid(np, "ilvl"), "val") ?? 0); }
      else {
        const s = styleNum.get(attr(kid(pPr, "pStyle"), "val"));
        if (s) ({ numId, ilvl } = s);
        if (np && kid(np, "ilvl")) ilvl = Number(attr(kid(np, "ilvl"), "val"));
      }
      if (!numId || numId === "0") return "";
      const num = nums.get(numId);
      const lv = num && abs.get(num.abs);
      if (!lv || !lv.get(ilvl)) return "";
      const c = counter.get(numId) || [];
      for (let i = 0; i <= ilvl; i++) if (c[i] == null) c[i] = (num.over.get(i) ?? lv.get(i)?.start ?? 1) - (i === ilvl ? 1 : 0);
      c[ilvl]++;
      c.length = ilvl + 1;
      counter.set(numId, c);
      const L = lv.get(ilvl);
      if (fmtNum(1, L.fmt) == null) return "";
      return L.text.replace(/%(\d)/g, (_, d) => fmtNum(c[d - 1] ?? 1, lv.get(d - 1)?.fmt || "decimal") ?? "").trim() + " ";
    };
  }

  // ---------------------------------------------------------------- rumus (OMML) → teks sederhana (cadangan bila modul rumus gagal dimuat)
  function omml(el) {
    const n = el.localName;
    const sub = (name) => kid(el, name) ? omml(kid(el, name)) : "";
    const pr = (name) => kid(el, name);
    const kurung = (s) => (/^[\w.]+$/.test(s.replace(/<[^>]+>/g, "")) ? s : `(${s})`);
    switch (n) {
      case "t": return esc(el.textContent);
      case "f": return `${kurung(sub("num"))}/${kurung(sub("den"))}`;
      case "sSup": return `${sub("e")}<sup>${sub("sup")}</sup>`;
      case "sSub": return `${sub("e")}<sub>${sub("sub")}</sub>`;
      case "sSubSup": return `${sub("e")}<sub>${sub("sub")}</sub><sup>${sub("sup")}</sup>`;
      case "rad": { const d = sub("deg"); return `${d ? `<sup>${d}</sup>` : ""}√${kurung(sub("e"))}`; }
      case "d": {
        const p = pr("dPr");
        const beg = attr(kid(p, "begChr"), "val") ?? "(", end = attr(kid(p, "endChr"), "val") ?? ")", sep = attr(kid(p, "sepChr"), "val") ?? ",";
        return esc(beg) + kids(el, "e").map(omml).join(esc(sep)) + esc(end);
      }
      case "nary": {
        const ch = attr(kid(pr("naryPr"), "chr"), "val") ?? "∫";
        const lo = sub("sub"), hi = sub("sup");
        return `${esc(ch)}${lo ? `<sub>${lo}</sub>` : ""}${hi ? `<sup>${hi}</sup>` : ""}${sub("e")}`;
      }
      case "rPr": case "fPr": case "sSupPr": case "sSubPr": case "radPr": case "dPr": case "naryPr": case "ctrlPr": case "oMathParaPr": case "degHide": return "";
      default: return kids(el).map(omml).join("");
    }
  }

  // OMML (Equation Word) → LaTeX, lalu jadi rumus sungguhan (MathML) lewat CBT_EDITOR.rumusHtml
  const TEX_ESC = { "\\": "\\backslash ", "{": "\\{", "}": "\\}", "#": "\\#", "$": "\\$", "%": "\\%", "&": "\\&", _: "\\_", "^": "\\hat{}", "~": "\\sim " };
  const NARY = { "∑": "\\sum", "∏": "\\prod", "∐": "\\coprod", "∫": "\\int", "∬": "\\iint", "∭": "\\iiint", "∮": "\\oint", "⋃": "\\bigcup", "⋂": "\\bigcap", "⋁": "\\bigvee", "⋀": "\\bigwedge" };
  const AKSEN = { "̂": "\\hat", "̃": "\\tilde", "⃗": "\\vec", "̄": "\\bar", "̇": "\\dot", "̈": "\\ddot", "́": "\\acute", "̀": "\\grave", "̆": "\\breve", "̌": "\\check" };
  const PAGAR = { "(": "(", ")": ")", "[": "[", "]": "]", "{": "\\{", "}": "\\}", "|": "|", "‖": "\\|", "⟨": "\\langle", "⟩": "\\rangle", "〈": "\\langle", "〉": "\\rangle", "⌊": "\\lfloor", "⌋": "\\rfloor", "⌈": "\\lceil", "⌉": "\\rceil", "": "." };
  const FUNGSI = new Set(["sin", "cos", "tan", "cot", "sec", "csc", "log", "ln", "lim", "exp", "max", "min", "arcsin", "arccos", "arctan", "sinh", "cosh", "tanh", "det"]);
  function ommlTex(el) {
    const n = el.localName;
    const sub = (name) => (kid(el, name) ? ommlTex(kid(el, name)) : "");
    const val = (prName, name) => attr(kid(kid(el, prName), name), "val");
    const g = (s) => `{${s}}`;
    switch (n) {
      case "r": {
        const t = kids(el, "t").map((x) => x.textContent).join("");
        const tegak = attr(kid(kid(el, "rPr"), "sty"), "val") === "p" || kid(kid(el, "rPr"), "nor");
        const tx = [...t].map((c) => TEX_ESC[c] ?? (c === " " ? "\\ " : c)).join("");
        if (FUNGSI.has(t.trim())) return `\\${t.trim()} `;
        return tegak && /[A-Za-z]{2,}/.test(t) ? `\\mathrm{${tx}}` : tx;
      }
      case "f": return val("fPr", "type") === "lin" ? `${g(sub("num"))}/${g(sub("den"))}` : val("fPr", "type") === "noBar" ? `\\binom${g(sub("num"))}${g(sub("den"))}` : `\\frac${g(sub("num"))}${g(sub("den"))}`;
      case "sSup": return `${g(sub("e"))}^${g(sub("sup"))}`;
      case "sSub": return `${g(sub("e"))}_${g(sub("sub"))}`;
      case "sSubSup": return `${g(sub("e"))}_${g(sub("sub"))}^${g(sub("sup"))}`;
      case "sPre": return `{}_${g(sub("sub"))}^${g(sub("sup"))}${g(sub("e"))}`;
      case "rad": { const d = sub("deg").trim(); return d && !onOff(kid(kid(el, "radPr"), "degHide")) ? `\\sqrt[${d}]${g(sub("e"))}` : `\\sqrt${g(sub("e"))}`; }
      case "d": {
        const p = kid(el, "dPr");
        const beg = attr(kid(p, "begChr"), "val") ?? "(", end = attr(kid(p, "endChr"), "val") ?? ")", sep = attr(kid(p, "sepChr"), "val") ?? "|";
        const isi = kids(el, "e").map(ommlTex).join(kids(el, "e").length > 1 ? (PAGAR[sep] ?? sep) : "");
        return `\\left${PAGAR[beg] ?? "("} ${isi} \\right${PAGAR[end] ?? ")"}`;
      }
      case "nary": {
        const p = kid(el, "naryPr");
        const op = NARY[attr(kid(p, "chr"), "val") ?? "∫"] || "\\int";
        const lo = onOff(kid(p, "subHide")) ? "" : sub("sub"), hi = onOff(kid(p, "supHide")) ? "" : sub("sup");
        return `${op}${lo ? `_${g(lo)}` : ""}${hi ? `^${g(hi)}` : ""} ${sub("e")}`;
      }
      case "func": return `${sub("fName")} ${g(sub("e"))}`;
      case "limLow": { const e = sub("e").trim(); return /^\\(lim|max|min)\s*$/.test(e) ? `${e.trim()}_${g(sub("lim"))}` : `\\underset${g(sub("lim"))}${g(e)}`; }
      case "limUpp": return `\\overset${g(sub("lim"))}${g(sub("e"))}`;
      case "acc": return `${AKSEN[val("accPr", "chr") ?? "̂"] || "\\hat"}${g(sub("e"))}`;
      case "bar": return `${val("barPr", "pos") === "top" ? "\\overline" : "\\underline"}${g(sub("e"))}`;
      case "groupChr": return `${val("groupChrPr", "pos") === "top" ? "\\overbrace" : "\\underbrace"}${g(sub("e"))}`;
      case "m": return `\\begin{matrix} ${kids(el, "mr").map((r) => kids(r, "e").map(ommlTex).join(" & ")).join(" \\\\ ")} \\end{matrix}`;
      case "eqArr": return `\\begin{array}{l} ${kids(el, "e").map(ommlTex).join(" \\\\ ")} \\end{array}`;
      case "rPr": case "fPr": case "sSupPr": case "sSubPr": case "sSubSupPr": case "sPrePr": case "radPr": case "dPr": case "naryPr": case "funcPr": case "limLowPr": case "limUppPr":
      case "accPr": case "barPr": case "groupChrPr": case "mPr": case "eqArrPr": case "ctrlPr": case "oMathParaPr": case "boxPr": case "borderBoxPr": case "phantPr": return "";
      default: return kids(el).map(ommlTex).join("");
    }
  }
  async function rumusDariWord(el) {
    try {
      await CBT_EDITOR.loadKatex();
      const tex = ommlTex(el).replace(/\s+/g, " ").trim();
      if (tex) return CBT_EDITOR.rumusHtml(tex);
    } catch (_) { /* tidak bisa: pakai teks sederhana */ }
    return `<i>${omml(el)}</i>`;
  }

  // ---------------------------------------------------------------- baca dokumen
  async function bacaDocx(file) {
    const JSZip = await loadZip();
    let zip;
    try { zip = await JSZip.loadAsync(await file.arrayBuffer()); }
    catch (_) { throw new Error("File ini bukan dokumen Word .docx. Di Word pilih File → Save As → Word Document (.docx)."); }
    const xml = async (p) => { const f = zip.file(p); return f ? new DOMParser().parseFromString(await f.async("string"), "application/xml") : null; };
    const doc = await xml("word/document.xml");
    if (!doc) throw new Error("Isi dokumen Word tidak terbaca. Simpan ulang sebagai .docx lalu coba lagi.");
    const rels = new Map();
    const relXml = await xml("word/_rels/document.xml.rels");
    if (relXml) kids(relXml.documentElement).forEach((r) => rels.set(r.getAttribute("Id"), r.getAttribute("Target")));
    const nomor = numberingOf(await xml("word/numbering.xml"), await xml("word/styles.xml"));

    const gambar = []; // { blob, ext, nama }
    const gambarIdx = new Map();
    async function ambilGambar(rid) {
      const t = rels.get(rid);
      if (!t) return null;
      const p = t.startsWith("/") ? t.slice(1) : `word/${t}`.replace(/\/[^/]+\/\.\.\//g, "/");
      if (gambarIdx.has(p)) return gambarIdx.get(p);
      const f = zip.file(p);
      if (!f) return null;
      const ext = (p.split(".").pop() || "").toLowerCase();
      const type = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", bmp: "image/bmp", webp: "image/webp" }[ext];
      const i = gambar.length;
      gambar.push({ blob: type ? new Blob([await f.async("uint8array")], { type }) : null, ext, nama: p.split("/").pop() });
      gambarIdx.set(p, i);
      return i;
    }

    // run & paragraf → potongan { t: teks polos, h: html }
    async function isiInline(el, out, fmt = {}) {
      for (const c of kids(el)) {
        const n = c.localName;
        if (n === "r") {
          const rp = kid(c, "rPr");
          const f = {
            b: onOff(kid(rp, "b")), i: onOff(kid(rp, "i")), u: kid(rp, "u") && attr(kid(rp, "u"), "val") !== "none",
            sup: attr(kid(rp, "vertAlign"), "val") === "superscript", sub: attr(kid(rp, "vertAlign"), "val") === "subscript"
          };
          const bungkus = (h) => {
            if (f.sup) h = `<sup>${h}</sup>`; if (f.sub) h = `<sub>${h}</sub>`;
            if (f.u) h = `<u>${h}</u>`; if (f.i) h = `<i>${h}</i>`; if (f.b) h = `<b>${h}</b>`;
            return h;
          };
          for (const x of kids(c)) {
            const m = x.localName;
            if (m === "t") out.push({ t: x.textContent, h: bungkus(esc(x.textContent)) });
            else if (m === "tab") out.push({ t: "\t", h: " " });
            else if (m === "br" || m === "cr") out.push({ t: "\n", h: "<br>" });
            else if (m === "drawing" || m === "pict" || m === "AlternateContent") {
              const blip = deep(x, "blip")[0], vimg = deep(x, "imagedata")[0];
              const rid = blip ? blip.getAttribute("r:embed") : vimg ? vimg.getAttribute("r:id") : null;
              const idx = rid ? await ambilGambar(rid) : null;
              if (idx != null) {
                const ext = deep(x, "extent")[0];
                const w = ext ? Math.round(Number(ext.getAttribute("cx")) / 9525) : 0;
                out.push({ t: "", h: `<img data-wimg="${idx}"${w > 0 ? ` width="${Math.min(w, 900)}"` : ""}>`, img: idx });
              }
            }
          }
        } else if (n === "oMath" || n === "oMathPara") {
          out.push({ t: c.textContent, h: await rumusDariWord(c), rumus: true });
        } else if (["hyperlink", "smartTag", "ins", "fldSimple", "sdt", "sdtContent", "customXml"].includes(n)) {
          await isiInline(c, out, fmt);
        }
      }
      return out;
    }

    // blok: paragraf atau tabel (urut seperti di dokumen)
    const blok = [];
    async function paragraf(p) {
      const pPr = kid(p, "pPr");
      const pre = nomor(pPr);
      const seg = await isiInline(p, []);
      return { jenis: "p", pre, seg };
    }
    async function tabel(tbl) {
      const baris = [];
      for (const tr of kids(tbl, "tr")) {
        const sel = [];
        for (const tc of kids(tr, "tc")) {
          const ps = [];
          for (const c of kids(tc)) if (c.localName === "p") ps.push(await paragraf(c)); else if (c.localName === "tbl") ps.push(...(await tabel(c)).sel.flat());
          const span = Number(attr(kid(kid(tc, "tcPr"), "gridSpan"), "val") || 1);
          sel.push({ ps, span });
        }
        baris.push(sel);
      }
      return { jenis: "tbl", baris, sel: baris.map((r) => r.flatMap((c) => c.ps)) };
    }
    const body = kid(doc.documentElement, "body");
    for (const c of kids(body)) {
      if (c.localName === "p") blok.push(await paragraf(c));
      else if (c.localName === "tbl") blok.push(await tabel(c));
      else if (c.localName === "sdt") for (const x of kids(kid(c, "sdtContent"))) { if (x.localName === "p") blok.push(await paragraf(x)); else if (x.localName === "tbl") blok.push(await tabel(x)); }
    }
    return { blok, gambar };
  }

  // ---------------------------------------------------------------- dari blok → soal
  const JUDUL = [
    [/^(pilihan\s+ganda\s+kompleks|pg\s*kompleks|pgk|multiple\s+answers?)\b/i, "pg_kompleks"],
    [/^(pilihan\s+ganda|multiple\s+choice)\b/i, "pg"],
    [/^(benar\s*[-/]?\s*salah|b\s*\/\s*s|true\s*[-/]?\s*false)\b/i, "benar_salah"],
    [/^(menjodohkan|jodohkan|pasangkan|matching)\b/i, "menjodohkan"],
    [/^(isian(\s+singkat)?|isilah|short\s+answers?)\b/i, "isian"],
    [/^(essay|esai|essai|uraian|soal\s+uraian)\b/i, "essay"]
  ];
  const RE_SOAL = /^\s*(\d{1,3})\s*[.)]\s*/;
  const RE_OPSI = /^\s*\(?([A-Ja-j])\s*[.)]\s*/;
  const RE_KUNCI = /^\s*(kunci(\s+jawaban)?|jawaban(\s+benar)?|key|answer(\s+key)?|الإجابة|الجواب)\s*[:=]\s*/i;
  const RE_PEDOMAN = /^\s*(pedoman(\s+penilaian)?|rubrik|guide|scoring\s+guide)\s*[:=]\s*/i;
  const RE_JENIS = /^\s*(jenis(\s+soal)?|tipe|type)\s*[:=]\s*/i;

  function judulJenis(teks) {
    const t = teks.trim().replace(/^([IVX]+|[A-H])\s*[.)]\s*/, "").replace(/^(soal|bagian|section)\s+/i, "");
    if (teks.length > 140 || RE_SOAL.test(teks)) return null;
    for (const [re, tipe] of JUDUL) {
      const m = t.match(re);
      if (m && /^\s*($|[:.\-–—(!])/.test(t.slice(m[0].length))) return tipe;
    }
    return null;
  }
  // buang n karakter teks pertama dari potongan (nomor/huruf yang diketik)
  function potong(seg, n) {
    const out = [];
    for (const s of seg) {
      if (n <= 0 || s.img != null || s.rumus) { out.push(s); continue; }
      if (s.t.length <= n) { n -= s.t.length; continue; }
      const sisa = s.t.slice(n);
      n = 0;
      out.push({ ...s, t: sisa, h: s.h.replace(/^((?:<[^>]+>)*)([\s\S]*?)((?:<\/[^>]+>)*)$/, (_, a, isi, z) => a + esc(sisa) + z) });
    }
    return out;
  }
  const teksDari = (seg) => seg.map((s) => s.t).join("");
  const htmlDari = (seg) => seg.map((s) => s.h).join("").replace(/^(\s|&nbsp;|<br>)+|(\s|&nbsp;|<br>)+$/g, "");
  function tabelHtml(b) {
    return `<table>${b.baris.map((r) => `<tr>${r.map((c) => `<td${c.span > 1 ? ` colspan="${c.span}"` : ""}>${c.ps.map((p) => htmlDari(p.seg)).filter(Boolean).map((h) => `<p>${h}</p>`).join("")}</td>`).join("")}</tr>`).join("")}</table>`;
  }

  function susun(blok) {
    // ratakan: tabel yang berisi pilihan/kunci/nomor diperlakukan sebagai baris-baris
    const baris = [];
    for (const b of blok) {
      if (b.jenis === "tbl") {
        const ps = b.sel.flat();
        const ada = ps.some((p) => { const t = p.pre + teksDari(p.seg); return RE_OPSI.test(t) || RE_KUNCI.test(t) || RE_SOAL.test(t); });
        if (ada) ps.forEach((p) => baris.push(p));
        else baris.push({ jenis: "tbl", html: tabelHtml(b), img: b.sel.flat().flatMap((p) => p.seg.filter((s) => s.img != null).map((s) => s.img)) });
      } else baris.push(b);
    }
    const soal = [];
    const abaikan = [];
    let tipe = "pg", cur = null, bagian = null; // bagian: "q" | huruf opsi
    const tambah = (html, img = []) => {
      if (!cur || cur.tutup) return false;
      if (!html) return true;
      if (bagian === "q") cur.q.push(html); else cur.opsi.get(bagian).push(html);
      img.forEach((i) => cur.img.add(i));
      return true;
    };
    for (const b of baris) {
      if (b.jenis === "tbl") { if (!tambah(b.html, b.img)) abaikan.push("[tabel]"); continue; }
      const teks = b.pre + teksDari(b.seg);
      const imgs = b.seg.filter((s) => s.img != null).map((s) => s.img);
      if (!teks.trim() && !imgs.length) continue;
      // bagian teks yang diketik (bukan nomor otomatis) dipakai untuk memotong awalan
      const ketik = (m) => potong(b.seg, Math.max(0, m[0].length - b.pre.length));
      const j = judulJenis(teks);
      if (j) { tipe = j; if (cur) cur.tutup = true; continue; }
      let m;
      if ((m = teks.match(RE_SOAL))) {
        cur = { no: Number(m[1]), tipe, q: [], opsi: new Map(), kunci: null, pedoman: null, img: new Set(), rumus: false, tutup: false };
        soal.push(cur);
        bagian = "q";
        const seg = ketik(m);
        cur.rumus ||= seg.some((s) => s.rumus);
        tambah(htmlDari(seg), imgs);
        continue;
      }
      if (!cur || cur.tutup) { abaikan.push(teks.trim().slice(0, 80)); continue; }
      if ((m = teks.match(RE_KUNCI)) && cur.tipe !== "essay") { cur.kunci = teks.slice(m[0].length).trim(); cur.tutup = true; continue; }
      if ((m = teks.match(RE_KUNCI)) || (m = teks.match(RE_PEDOMAN))) { cur.pedoman = htmlDari(ketik(m)); cur.tutup = true; continue; }
      if ((m = teks.match(RE_JENIS))) { const t = judulJenis(teks.slice(m[0].length)) || ({ pg: "pg", pgk: "pg_kompleks", bs: "benar_salah", jodoh: "menjodohkan", isian: "isian" })[teks.slice(m[0].length).trim().toLowerCase()]; if (t) cur.tipe = t; continue; }
      if ((m = teks.match(RE_OPSI)) && cur.tipe !== "essay" && cur.tipe !== "isian" && cur.tipe !== "benar_salah") {
        // beberapa pilihan dalam satu baris: "A. 14 <Tab> B. 20 <Tab> C. 24"
        const polos = !imgs.length && !b.seg.some((s) => s.rumus);
        const bagianTeks = polos ? teks.split(/(?:\t|\s{3,})(?=\(?[A-Ja-j]\s*[.)]\s)/) : [teks];
        if (bagianTeks.length > 1) {
          for (const t of bagianTeks) {
            const mm = t.match(RE_OPSI);
            if (!mm) { tambah(esc(t.trim())); continue; }
            bagian = mm[1].toUpperCase();
            if (!cur.opsi.has(bagian)) cur.opsi.set(bagian, []);
            tambah(esc(t.slice(mm[0].length).trim()));
          }
          continue;
        }
        bagian = m[1].toUpperCase();
        if (!cur.opsi.has(bagian)) cur.opsi.set(bagian, []);
        const seg = ketik(m);
        cur.rumus ||= seg.some((s) => s.rumus);
        tambah(htmlDari(seg), imgs);
        continue;
      }
      cur.rumus ||= b.seg.some((s) => s.rumus);
      tambah(htmlDari(b.seg), imgs);
    }
    return { soal, abaikan };
  }

  // ---------------------------------------------------------------- analisis untuk dialog impor
  const teksHtml = (h) => { const d = document.createElement("div"); d.innerHTML = h; return d.textContent.trim() || (/<img/i.test(h) ? "[gambar]" : ""); };
  const para = (arr) => arr.filter(Boolean).map((h) => (/^<table/.test(h) ? h : `<p>${h}</p>`)).join("");

  async function analyse(file, bank, parseRow) {
    const { blok, gambar } = await bacaDocx(file);
    const { soal, abaikan } = susun(blok);
    if (!soal.length) throw new Error('Tidak ada soal yang terbaca. Soal harus diberi nomor ("1. ...") dan pilihan jawaban diberi huruf ("A. ..."). Lihat contoh dari tombol "Unduh contoh Word".');
    const letters = "ABCDE".slice(0, bank.jumlah_opsi || 5).split("");
    const rows = soal.map((s) => {
      const html = (k) => (k === "q" ? para(s.q) : k === "kunci" ? (s.pedoman ? `<p>${s.pedoman}</p>` : "") : para(s.opsi.get(k.slice(5)) || []));
      const get = (k) => (k === "kunci" ? (s.tipe === "essay" ? teksHtml(s.pedoman || "") : s.kunci || "") : teksHtml(html(k)));
      const r = parseRow(s.tipe, get, letters, html);
      const lebih = [...s.opsi.keys()].filter((L) => !"ABCDE".includes(L));
      if (lebih.length) r.errors.push(`Pilihan ${lebih.join(", ")} terlalu banyak (maksimal A–E)`);
      const rusak = [...s.img].filter((i) => !gambar[i].blob);
      if (rusak.length) r.errors.push(`Gambar format ${[...new Set(rusak.map((i) => gambar[i].ext.toUpperCase()))].join("/")} tidak bisa dipakai (ganti dengan gambar PNG/JPG)`);
      if (!s.kunci && !["essay", "menjodohkan"].includes(s.tipe) && !r.errors.some((e) => /Kunci/.test(e))) r.errors.push('Baris "Kunci: ..." tidak ada');
      return { line: s.no, q: teksHtml(para(s.q)), jenis: s.tipe, soal: r.soal, errors: r.errors, img: [...s.img], rumus: s.rumus };
    });
    return { rows, gambar, abaikan };
  }

  // gambar data-wimg → unggah ke bucket soal → data-soal
  async function unggahGambar(semua, gambar, bankId, onStep) {
    const rows = semua.filter((r) => !r._diunggah); // simpan diulang sesudah gagal: jangan unggah dua kali
    const pakai = [...new Set(rows.flatMap((r) => r.img))];
    const path = new Map();
    for (const [n, i] of pakai.entries()) {
      onStep?.(n + 1, pakai.length);
      path.set(i, await CBT_EDITOR.uploadImage(bankId, gambar[i].blob));
    }
    const ganti = (h) => (typeof h === "string" ? CBT_EDITOR.sanitize(h.replace(/<img data-wimg="(\d+)"/g, (_, i) => `<img data-soal="${path.get(Number(i))}"`)) : h);
    rows.forEach((r) => {
      r.soal.pertanyaan = ganti(r.soal.pertanyaan);
      if (Array.isArray(r.soal.opsi)) r.soal.opsi = r.soal.opsi.map((o) => ({ ...o, teks: ganti(o.teks) }));
      if (r.soal.kunci?.pedoman) r.soal.kunci = { pedoman: ganti(r.soal.kunci.pedoman) };
      r._diunggah = true;
    });
    return pakai.length;
  }

  // ---------------------------------------------------------------- contoh .docx
  function contohIsi(lang, n) {
    const L = "ABCDE".slice(0, n).split("");
    const en = lang === "en", ar = lang === "ar";
    const pil = (arr) => arr.slice(0, n).map((t, i) => `${L[i]}. ${t}`);
    return en ? [
      ["h", "MULTIPLE CHOICE"], ["", "1. She ___ to school every day."], ...pil(["go", "goes", "going", "gone", "went"]).map((t) => ["", t]), ["k", "Key: B"],
      ["h", "MULTIPLE ANSWERS"], ["", "2. Which words are verbs?"], ...pil(["run", "happy", "write", "table", "sing"]).map((t) => ["", t]), ["k", n >= 5 ? "Key: A, C, E" : "Key: A, C"],
      ["h", "TRUE / FALSE"], ["", "3. The sun rises in the east."], ["k", "Key: T"],
      ["h", "MATCHING"], ["", "4. Match the words with their meanings."], ["", "A. Big = Large"], ["", "B. Happy = Glad"], ["", "C. Fast = Quick"], ["", "D. = Slow"],
      ["h", "SHORT ANSWER"], ["", "5. The past tense of 'eat' is ..."], ["k", "Key: ate"],
      ["h", "ESSAY"], ["", "6. Describe your daily activities in at least five sentences."], ["k", "Guide: simple present tense, at least 5 sentences"]
    ] : [
      ["h", "PILIHAN GANDA"],
      ...(ar ? [["", "1. ما معنى كلمة «كِتَاب»؟"], ...pil(["buku", "pena", "meja", "kursi", "pintu"]).map((t) => ["", t]), ["k", "Kunci: A"]]
        : [["", "1. Hasil dari 2 + 3 × 4 adalah ..."], ...pil(["14", "20", "24", "10", "9"]).map((t) => ["", t]), ["k", "Kunci: A"]]),
      ["h", "PG KOMPLEKS"], ["", "2. Manakah yang termasuk bilangan prima?"], ...pil(["2", "4", "7", "9", "11"]).map((t) => ["", t]), ["k", n >= 5 ? "Kunci: A, C, E" : "Kunci: A, C"],
      ["h", "BENAR / SALAH"], ["", "3. Matahari terbit dari arah timur."], ["k", "Kunci: B"],
      ["h", "MENJODOHKAN"], ["", "4. Pasangkan provinsi dengan ibukotanya."], ["", "A. Jawa Barat = Bandung"], ["", "B. Jawa Tengah = Semarang"], ["", "C. Jawa Timur = Surabaya"], ["", "D. = Serang"],
      ["h", "ISIAN SINGKAT"], ["", "5. Ibukota negara Indonesia adalah ..."], ["k", "Kunci: Jakarta; DKI Jakarta"],
      ["h", "ESSAY"], ["", "6. Jelaskan proses terjadinya hujan!"], ["k", "Pedoman: penguapan, kondensasi, presipitasi"]
    ];
  }
  const PETUNJUK = {
    id: [
      "Cara menulis soal untuk diimpor (hapus bagian petunjuk ini boleh, tidak wajib):",
      "• Tulis judul bagian sesuai jenis soal: PILIHAN GANDA, PG KOMPLEKS, BENAR / SALAH, MENJODOHKAN, ISIAN SINGKAT, ESSAY. Semua soal di bawah judul memakai jenis itu. Tanpa judul = Pilihan Ganda.",
      "• Setiap soal diawali nomor: 1. 2. 3. (boleh diketik atau penomoran otomatis Word).",
      "• Pilihan jawaban diawali huruf: A. B. C. D. E. — satu baris per pilihan, atau sebaris dipisah tombol Tab.",
      "• Akhiri setiap soal dengan baris Kunci: — PG: satu huruf (Kunci: B). PG Kompleks: beberapa huruf (Kunci: A, C). Benar/Salah: Kunci: B atau Kunci: S. Isian: jawaban benar, pisahkan dengan titik koma bila lebih dari satu.",
      "• Menjodohkan: tiap pilihan ditulis pernyataan = jawaban. Jawaban pengecoh ditulis = jawaban saja. Tidak perlu baris Kunci; urutan jawaban diacak saat impor.",
      "• Essay: boleh ditambah baris Pedoman: ... (pedoman penilaian).",
      "• Gambar, tabel, huruf tebal/miring, pangkat (x²) dan indeks (H₂O) ikut terimpor. Rumus (Equation Word) ikut terimpor — periksa lagi di editor.",
      "• Teks sebelum soal nomor 1 (judul, identitas, petunjuk) diabaikan."
    ],
    en: [
      "How to write questions for import (you may delete these instructions):",
      "• Write a section title for the question type: MULTIPLE CHOICE, MULTIPLE ANSWERS, TRUE / FALSE, MATCHING, SHORT ANSWER, ESSAY. No title = Multiple Choice.",
      "• Start every question with a number: 1. 2. 3. (typed or Word automatic numbering).",
      "• Start answer choices with a letter: A. B. C. D. E. — one per line, or on one line separated with the Tab key.",
      "• End every question with a Key: line — MC: one letter. Multiple answers: several letters (Key: A, C). True/False: Key: T or Key: F. Short answer: the correct answer; separate alternatives with a semicolon.",
      "• Matching: write each choice as statement = answer; a distractor is = answer only. No Key line needed.",
      "• Essay: you may add a Guide: ... line (scoring guide).",
      "• Pictures, tables, bold/italic, superscript and subscript are imported. Equations are imported too — check them in the editor.",
      "• Text before question 1 (titles, identity, instructions) is ignored."
    ]
  };
  async function downloadTemplate(bank) {
    const JSZip = await loadZip();
    const n = bank.jumlah_opsi || 5;
    const lang = window.CBT_LANG ? CBT_LANG.kode(bank.bahasa) : "id";
    const x = (s) => esc(s).replace(/"/g, "&quot;");
    const rtl = (s) => /[\u0600-\u06FF]/.test(s);
    const P = (t, { b = false, sz = 24, warna = null, i = false } = {}) =>
      `<w:p><w:pPr>${rtl(t) ? "<w:bidi/>" : ""}<w:spacing w:after="60"/></w:pPr><w:r><w:rPr>${b ? "<w:b/>" : ""}${i ? "<w:i/>" : ""}${warna ? `<w:color w:val="${warna}"/>` : ""}<w:sz w:val="${sz}"/>${rtl(t) ? "<w:rtl/><w:rFonts w:cs=\"Traditional Arabic\"/><w:szCs w:val=\"32\"/>" : ""}</w:rPr><w:t xml:space="preserve">${x(t)}</w:t></w:r></w:p>`;
    const isi = [
      P(`${lang === "en" ? "QUESTIONS" : "SOAL"} — ${bank.kode}`, { b: true, sz: 30, warna: "0F766E" }),
      ...PETUNJUK[lang === "en" ? "en" : "id"].map((t, k) => P(t, { sz: 18, warna: "B45309", i: k > 0 })),
      P(""),
      ...contohIsi(lang, n).map(([jenis, t]) => (jenis === "h" ? P("") + P(t, { b: true, sz: 24, warna: "0F766E" }) : P(t, { b: jenis === "k", warna: jenis === "k" ? "15803D" : null })))
    ].join("");
    const z = new JSZip();
    z.file("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
    z.file("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
    z.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${isi}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="709" w:footer="709" w:gutter="0"/></w:sectPr></w:body></w:document>`);
    const blob = await z.generateAsync({ type: "blob", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `contoh-soal-word-${bank.kode}.docx`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  window.CBT_IMPOR_WORD = { analyse, unggahGambar, downloadTemplate, _bacaDocx: bacaDocx, _susun: susun };
})();
