// A-CBT — impor soal dari Excel ke satu bank soal (halaman soal.html).
// Template sederhana: SATU sheet, satu baris = satu soal:
//   No | Jenis | Pertanyaan | Opsi A..E | Kunci
// Jenis: PG, PGK, BS, JODOH, ISIAN, ESSAY (kosong = PG).
// Gambar tidak ikut dari Excel: sisipkan lewat editor setelah impor.
// Butuh: supabase-client.js (CBT_AUTH), crud.js (CBT_CRUD), komposisi.js (CBT_KOMP).
(() => {
  // xlsx-js-style = SheetJS + gaya sel (garis, warna) untuk template
  const XLSX_URL = "https://cdn.jsdelivr.net/npm/xlsx-js-style@1.2.0/dist/xlsx.bundle.js";
  const OPSI = "ABCDE".split("");
  const ORDER = ["pg", "pg_kompleks", "benar_salah", "menjodohkan", "isian", "essay"];
  const KODE_JENIS = { pg: "PG", pg_kompleks: "PGK", benar_salah: "BS", menjodohkan: "JODOH", isian: "ISIAN", essay: "ESSAY" };
  const HEAD = ["No", "Jenis", "Pertanyaan", "Opsi A", "Opsi B", "Opsi C", "Opsi D", "Opsi E", "Kunci"];

  let xlsxPromise = null;
  function loadXlsx() {
    xlsxPromise ||= new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = XLSX_URL;
      s.onload = () => resolve(window.XLSX);
      s.onerror = () => {
        xlsxPromise = null;
        reject(new Error("Gagal memuat modul Excel. Periksa koneksi internet."));
      };
      document.head.appendChild(s);
    });
    return xlsxPromise;
  }

  function jenisTipe(v) {
    const k = String(v ?? "").toLowerCase().replace(/[^a-z]/g, "");
    if (!k || k === "pg" || k === "pilihanganda") return "pg";
    if (k === "pgk" || k.startsWith("pgkompleks") || k.startsWith("pilihangandakompleks") || k === "kompleks") return "pg_kompleks";
    if (k === "bs" || k.startsWith("benarsalah")) return "benar_salah";
    if (k.startsWith("jodoh") || k.startsWith("menjodohkan")) return "menjodohkan";
    if (k.startsWith("isian")) return "isian";
    if (k.startsWith("essay") || k.startsWith("esai") || k.startsWith("essai") || k.startsWith("uraian")) return "essay";
    return null;
  }

  function headerKey(h) {
    const k = String(h).trim().toLowerCase().replace(/[^a-z0-9]/g, "");
    if (k === "no" || k === "nomor") return "no";
    if (k.startsWith("jenis") || k.startsWith("tipe")) return "jenis";
    if (k.startsWith("pertanyaan") || k === "soal") return "q";
    if (k.startsWith("kunci") || k.startsWith("jawabanbenar")) return "kunci";
    const m = k.match(/^(?:opsi|pilihan)?([a-e])$/);
    if (m) return `opsi_${m[1].toUpperCase()}`;
    return null;
  }

  const escHtml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  // teks sel → HTML editor: tiap baris (Alt+Enter) jadi paragraf
  const toHtml = (s) =>
    String(s ?? "")
      .replace(/\r/g, "")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => `<p>${escHtml(l)}</p>`)
      .join("");
  const splitKeys = (s) =>
    String(s ?? "")
      .toUpperCase()
      .split(/[\s,;/]+/)
      .map((x) => x.trim())
      .filter(Boolean);
  const shuffle = (a) => {
    const b = [...a];
    for (let i = b.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [b[i], b[j]] = [b[j], b[i]];
    }
    return b;
  };

  function parseRow(tipe, get, letters) {
    const errors = [];
    const q = get("q");
    if (!q) errors.push("Pertanyaan kosong");
    const soal = { tipe, pertanyaan: toHtml(q), opsi: [], kunci: null, bobot: 1 };
    const filled = OPSI.filter((L) => get(`opsi_${L}`));

    if (tipe === "pg" || tipe === "pg_kompleks") {
      soal.opsi = letters.map((L) => ({ kode: L, teks: toHtml(get(`opsi_${L}`)) }));
      const empty = letters.filter((L) => !get(`opsi_${L}`));
      if (empty.length) errors.push(`Opsi ${empty.join(", ")} kosong`);
      const extra = filled.filter((L) => !letters.includes(L));
      if (extra.length) errors.push(`Bank soal ini memakai ${letters.length} opsi (A–${letters[letters.length - 1]}), opsi ${extra.join(", ")} harus dikosongkan`);
      const keys = [...new Set(splitKeys(get("kunci")))];
      const bad = keys.filter((k) => !letters.includes(k));
      if (!keys.length) errors.push("Kunci kosong");
      else if (bad.length) errors.push(`Kunci "${bad.join(", ")}" tidak dikenal`);
      else if (tipe === "pg" && keys.length > 1) errors.push("PG hanya satu kunci. Untuk jawaban lebih dari satu, isi Jenis = PGK");
      soal.kunci = tipe === "pg" ? keys[0] || null : keys.sort();
    } else if (tipe === "benar_salah") {
      // Opsi A..E = pernyataan; kunci B/S urut pernyataan
      const items = filled.map((L) => get(`opsi_${L}`));
      const keys = splitKeys(get("kunci")).map((k) => (["B", "BENAR", "T", "TRUE"].includes(k) ? "B" : ["S", "SALAH", "F", "FALSE"].includes(k) ? "S" : "?"));
      if (!items.length) errors.push("Tulis pernyataan di kolom Opsi A, B, C, ...");
      if (keys.includes("?")) errors.push("Kunci hanya boleh B (benar) atau S (salah), contoh B,S,B");
      else if (items.length && keys.length !== items.length) errors.push(`Ada ${items.length} pernyataan tapi ${keys.length} kunci`);
      soal.opsi = items.map((t, i) => ({ kode: String(i + 1), teks: toHtml(t) }));
      soal.kunci = Object.fromEntries(items.map((_, i) => [String(i + 1), keys[i]]).filter(([, v]) => v === "B" || v === "S"));
    } else if (tipe === "menjodohkan") {
      // Opsi = "pernyataan = jawaban"; "= jawaban" saja = pengecoh. Urutan jawaban diacak.
      const kiri = [];
      const kanan = [];
      filled.forEach((L) => {
        const cell = get(`opsi_${L}`);
        const i = cell.indexOf("=");
        if (i < 0) return errors.push(`Opsi ${L} belum memakai tanda "=" (contoh: Jawa Barat = Bandung)`);
        const a = cell.slice(0, i).trim();
        const b = cell.slice(i + 1).trim();
        if (!b) return errors.push(`Opsi ${L}: jawaban setelah "=" kosong`);
        const ans = { teks: b };
        kanan.push(ans);
        if (a) kiri.push({ teks: a, ans });
      });
      if (!errors.length && !kiri.length) errors.push('Isi pasangan di kolom Opsi, contoh: Jawa Barat = Bandung');
      if (!errors.length && kanan.length < 2) errors.push("Minimal 2 pasangan");
      const order = shuffle(kanan);
      soal.opsi = {
        kiri: kiri.map((x, i) => ({ kode: String(i + 1), teks: toHtml(x.teks) })),
        kanan: order.map((x, i) => ({ kode: OPSI[i], teks: toHtml(x.teks) }))
      };
      soal.kunci = Object.fromEntries(kiri.map((x, i) => [String(i + 1), OPSI[order.indexOf(x.ans)]]));
    } else if (tipe === "isian") {
      const ans = String(get("kunci"))
        .split(";")
        .map((s) => s.trim())
        .filter(Boolean);
      if (!ans.length) errors.push("Kunci (jawaban benar) kosong");
      soal.kunci = ans;
    } else {
      const ped = get("kunci");
      soal.kunci = ped ? { pedoman: toHtml(ped) } : null;
    }
    return { soal, errors };
  }

  async function analyse(file, bank) {
    const XLSX = await loadXlsx();
    const wb = XLSX.read(await file.arrayBuffer());
    const letters = OPSI.slice(0, bank.jumlah_opsi || 5);
    const out = [];
    let found = false;
    for (const name of wb.SheetNames) {
      if (/petunjuk/i.test(name)) continue;
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: false, defval: "" });
      const headIdx = rows.findIndex((r) => r.some((c) => headerKey(c) === "q"));
      if (headIdx < 0) continue;
      found = true;
      const cols = rows[headIdx].map(headerKey);
      rows.slice(headIdx + 1).forEach((row, i) => {
        const get = (k) => {
          const c = cols.indexOf(k);
          return c < 0 ? "" : String(row[c] ?? "").trim();
        };
        // baris kosong (atau hanya berisi nomor/jenis) dilewati
        if (cols.every((k, c) => !k || k === "no" || k === "jenis" || String(row[c] ?? "").trim() === "")) return;
        const jenis = get("jenis");
        const tipe = jenisTipe(jenis);
        const base = { sheet: name, line: headIdx + i + 2, q: get("q"), jenis: jenis || "PG" };
        if (!tipe) {
          out.push({ ...base, soal: { tipe: null }, errors: [`Jenis "${jenis}" tidak dikenal (isi PG, PGK, BS, JODOH, ISIAN, atau ESSAY)`] });
          return;
        }
        out.push({ ...base, ...parseRow(tipe, get, letters) });
      });
    }
    if (!found) throw new Error('Kolom "Pertanyaan" tidak ditemukan. Gunakan template dari tombol "Unduh template".');
    // urutkan per jenis (PG dulu), urutan baris dalam jenis tetap
    out.sort((a, b) => ORDER.indexOf(a.soal.tipe) - ORDER.indexOf(b.soal.tipe) || a.line - b.line);
    return { rows: out };
  }

  // ---- gaya sel (xlsx-js-style)
  const LINE = { style: "thin", color: { rgb: "94A3B8" } };
  const BORDER = { top: LINE, bottom: LINE, left: LINE, right: LINE };
  const ST = {
    head: { font: { bold: true, color: { rgb: "FFFFFF" } }, fill: { fgColor: { rgb: "0F766E" } }, alignment: { horizontal: "center", vertical: "center", wrapText: true }, border: BORDER },
    cell: { alignment: { vertical: "top", wrapText: true }, border: BORDER },
    center: { alignment: { horizontal: "center", vertical: "top", wrapText: true }, border: BORDER },
    contoh: { fill: { fgColor: { rgb: "FEF9C3" } }, alignment: { vertical: "top", wrapText: true }, border: BORDER },
    contohC: { fill: { fgColor: { rgb: "FEF9C3" } }, alignment: { horizontal: "center", vertical: "top", wrapText: true }, border: BORDER },
    title: { font: { bold: true, sz: 14, color: { rgb: "0F766E" } } },
    section: { font: { bold: true, sz: 12, color: { rgb: "0F766E" } } },
    text: { alignment: { vertical: "top", wrapText: true } },
    note: { font: { italic: true, color: { rgb: "B45309" } }, alignment: { vertical: "top", wrapText: true } }
  };
  const SOAL_ROWS = 100; // baris bergaris yang disiapkan

  function styleCell(ws, XLSX, r, c, s) {
    const ref = XLSX.utils.encode_cell({ r, c });
    ws[ref] ||= { t: "s", v: "" };
    ws[ref].s = s;
  }

  async function downloadTemplate(bank) {
    const XLSX = await loadXlsx();
    const n = bank.jumlah_opsi || 5;
    const komp = CBT_KOMP.norm(bank.komposisi);
    const set = CBT_KOMP.isSet(bank.komposisi);
    const pad = (arr) => [...arr, ...Array(5 - arr.length).fill("")];
    const contoh = {
      pg: ["Hasil dari 2 + 3 x 4 adalah ...", ...pad(["14", "20", "24", "10", "9"].slice(0, n)), "A"],
      pg_kompleks: ["Manakah yang termasuk bilangan prima?", ...pad(["2", "4", "7", "9", "11"].slice(0, n)), n >= 5 ? "A,C,E" : "A,C"],
      benar_salah: ["Tentukan benar atau salah pernyataan berikut.", "Matahari terbit dari timur", "1 jam = 100 menit", "Air mendidih pada suhu 100 °C", "", "", "B,S,B"],
      menjodohkan: ["Pasangkan provinsi dengan ibukotanya.", "Jawa Barat = Bandung", "Jawa Tengah = Semarang", "Jawa Timur = Surabaya", "= Serang", "", ""],
      isian: ["Ibukota negara Indonesia adalah ...", "", "", "", "", "", "Jakarta; DKI Jakarta"],
      essay: ["Jelaskan proses terjadinya hujan!", "", "", "", "", "", "Penguapan, kondensasi, presipitasi"]
    };
    const tipes = ORDER.filter((t) => !set || komp[t].jml > 0);
    const wb = XLSX.utils.book_new();

    // ================= Sheet 1: Petunjuk (dibuka pertama) =================
    const help = []; // [baris, gaya, merge?]
    const push = (row, style, merge = false) => help.push({ row, style, merge });
    push([`PETUNJUK PENGISIAN TEMPLATE SOAL — bank soal ${bank.kode}`], "title", true);
    push([""]);
    push(["A. LANGKAH"], "section", true);
    [
      '1. Buka sheet "Soal" (tab di bawah). Baris berwarna kuning adalah CONTOH: hapus atau timpa dengan soal Anda.',
      "2. Satu baris = satu soal. Isi mulai baris di bawah judul kolom. Urutan bebas; saat impor soal diurutkan per jenis (PG dulu).",
      '3. Simpan file (.xlsx), lalu di aplikasi buka bank soal, klik tombol "Soal", lalu tombol "Impor Excel", dan pilih file ini.',
      "4. Aplikasi mengecek setiap baris. Baris yang salah diberi keterangan dan dilewati; perbaiki lalu impor lagi."
    ].forEach((t) => push([t], "text", true));
    push([""]);
    push(["B. ARTI KOLOM DI SHEET SOAL"], "section", true);
    const artiStart = help.length;
    push(["Kolom", "Keterangan"], "head");
    [
      ["No", "Nomor urut, hanya untuk memudahkan Anda."],
      ["Jenis", `Jenis soal: ${tipes.map((t) => KODE_JENIS[t]).join(", ")}. Dikosongkan = PG.`],
      ["Pertanyaan", "Teks soal (wajib). Pindah baris di dalam sel: tekan Alt+Enter."],
      ["Opsi A – E", "Isinya tergantung jenis soal (lihat tabel C)."],
      ["Kunci", "Jawaban benar (lihat tabel C)."]
    ].forEach((r) => push(r, "row2"));
    const artiEnd = help.length;
    push([""]);
    push(["C. CARA MENGISI TIAP JENIS SOAL"], "section", true);
    const jenisStart = help.length;
    push(["Jenis", "Opsi A – E diisi", "Kunci diisi", "Contoh kunci"], "head");
    const rowsHelp = {
      pg: ["PG (boleh dikosongkan)", `Pilihan jawaban A sampai ${OPSI[n - 1]}`, "Satu huruf", "B"],
      pg_kompleks: ["PGK", `Pilihan jawaban A sampai ${OPSI[n - 1]}`, "Beberapa huruf, pisahkan koma", "A,C"],
      benar_salah: ["BS", "Pernyataan (boleh 1 sampai 5)", "B atau S, urut sesuai pernyataan", "B,S,B"],
      menjodohkan: ["JODOH", 'Pasangan "pernyataan = jawaban". Pengecoh ditulis "= jawaban"', "Tidak perlu diisi", "(kosong)"],
      isian: ["ISIAN", "Dikosongkan", "Jawaban benar; pisahkan ; bila lebih dari satu", "Jakarta; DKI Jakarta"],
      essay: ["ESSAY", "Dikosongkan", "Pedoman penilaian (boleh kosong)", "Penguapan, kondensasi, presipitasi"]
    };
    tipes.forEach((t) => push(rowsHelp[t], "row4"));
    const jenisEnd = help.length;
    push([""]);
    push(["D. CATATAN"], "section", true);
    [
      `• PG/PGK di bank soal ini memakai ${n} opsi (A–${OPSI[n - 1]}).${n < 5 ? " Kolom opsi sisanya dikosongkan." : ""}`,
      "• Nilai tiap soal dihitung otomatis dari bobot % di komposisi bank soal.",
      "• Gambar, rumus, dan tabel tidak bisa lewat Excel: sisipkan lewat editor soal setelah impor.",
      "• Angka seperti 0,5 atau 1/2 ketik dengan awalan tanda petik ( '0,5 ) agar tidak diubah otomatis oleh Excel.",
      '• Jangan mengubah nama sheet "Soal" dan judul kolomnya.',
      "• Huruf besar/kecil pada Jenis dan Kunci tidak berpengaruh (pgk = PGK, a,c = A,C)."
    ].forEach((t) => push([t], "text", true));

    const wsHelp = XLSX.utils.aoa_to_sheet(help.map((h) => h.row));
    wsHelp["!cols"] = [{ wch: 24 }, { wch: 48 }, { wch: 42 }, { wch: 26 }];
    wsHelp["!merges"] = [];
    help.forEach((h, r) => {
      if (h.merge) wsHelp["!merges"].push({ s: { r, c: 0 }, e: { r, c: 3 } });
      if (h.style === "title" || h.style === "section" || h.style === "text") styleCell(wsHelp, XLSX, r, 0, ST[h.style]);
    });
    // tabel B: keterangan digabung kolom B–D
    for (let r = artiStart; r < artiEnd; r++) {
      wsHelp["!merges"].push({ s: { r, c: 1 }, e: { r, c: 3 } });
      for (let c = 0; c < 4; c++) styleCell(wsHelp, XLSX, r, c, r === artiStart ? ST.head : c === 0 ? { ...ST.cell, font: { bold: true } } : ST.cell);
    }
    for (let r = jenisStart; r < jenisEnd; r++)
      for (let c = 0; c < 4; c++) styleCell(wsHelp, XLSX, r, c, r === jenisStart ? ST.head : c === 0 ? { ...ST.cell, font: { bold: true } } : ST.cell);
    wsHelp["!rows"] = help.map((h) => (h.style === "title" ? { hpt: 24 } : h.style === "text" ? { hpt: 30 } : {}));
    XLSX.utils.book_append_sheet(wb, wsHelp, "Petunjuk");

    // ================= Sheet 2: Soal (tabel bergaris) =================
    const data = [HEAD];
    tipes.forEach((t, i) => data.push([i + 1, KODE_JENIS[t], ...contoh[t]]));
    for (let no = tipes.length + 1; no <= SOAL_ROWS; no++) data.push([no]);
    const ws = XLSX.utils.aoa_to_sheet(data);
    ws["!cols"] = [5, 9, 48, 22, 22, 22, 22, 22, 18].map((wch) => ({ wch }));
    ws["!rows"] = [{ hpt: 22 }];
    for (let r = 0; r < data.length; r++) {
      const isContoh = r >= 1 && r <= tipes.length;
      for (let c = 0; c < HEAD.length; c++) {
        const mid = c === 0 || c === 1;
        styleCell(ws, XLSX, r, c, r === 0 ? ST.head : isContoh ? (mid ? ST.contohC : ST.contoh) : mid ? ST.center : ST.cell);
      }
    }
    XLSX.utils.book_append_sheet(wb, ws, "Soal");

    wb.Workbook = { Views: [{ activeTab: 0 }] }; // buka di sheet Petunjuk
    XLSX.writeFile(wb, `template-soal-${bank.kode}.xlsx`);
  }

  function open({ bank, list, onDone }) {
    const { createModal, toast, esc, friendlyError, confirmDialog } = CBT_CRUD;
    const db = CBT_AUTH.db;
    const m = createModal();
    m.el.querySelector(".modal").classList.add("modal-wide");
    m.head.textContent = `Impor Soal dari Excel — ${bank.kode}`;
    m.body.innerHTML = `
      <ol class="import-steps">
        <li><a href="#" data-act="tpl">Unduh template Excel</a> untuk bank soal ini (satu tabel: satu baris = satu soal; contoh tiap jenis soal ada di dalamnya).</li>
        <li>Tulis soal di Excel (lihat sheet <b>Petunjuk</b>), lalu pilih file di bawah. Soal dicek dulu sebelum disimpan.</li>
        <li>Gambar dan rumus disisipkan lewat editor setelah impor.</li>
      </ol>
      <label class="file-drop">
        <input type="file" accept=".xlsx,.xls" />
        <span data-label>📄 Klik untuk memilih file Excel (.xlsx), atau seret file ke sini</span>
      </label>
      <div data-result></div>`;
    m.foot.innerHTML = `
      <button type="button" class="btn btn-ghost" data-act="close">Tutup</button>
      <button type="button" class="btn btn-solid" data-act="save" disabled>Simpan</button>`;
    m.open();

    const drop = m.body.querySelector(".file-drop");
    const input = drop.querySelector("input");
    const result = m.body.querySelector("[data-result]");
    const saveBtn = m.foot.querySelector('[data-act="save"]');
    const closeBtn = m.foot.querySelector('[data-act="close"]');
    let parsed = [];

    m.body.querySelector('[data-act="tpl"]').onclick = (e) => {
      e.preventDefault();
      downloadTemplate(bank).catch((err) => toast(err.message, true));
    };
    const close = () => {
      m.close();
      setTimeout(() => m.el.remove(), 300);
    };
    closeBtn.onclick = close;
    ["dragover", "dragenter"].forEach((ev) =>
      drop.addEventListener(ev, (e) => {
        e.preventDefault();
        drop.classList.add("drag");
      })
    );
    ["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove("drag")));
    drop.addEventListener("drop", (e) => {
      e.preventDefault();
      if (e.dataTransfer.files[0]) handle(e.dataTransfer.files[0]);
    });
    input.onchange = () => input.files[0] && handle(input.files[0]);

    const strip = (s, n = 90) => {
      const t = String(s).replace(/\s+/g, " ").trim();
      return t.length > n ? `${t.slice(0, n)}…` : t;
    };
    const kunciText = (s) => {
      if (s.tipe === "pg") return s.kunci || "-";
      if (s.tipe === "pg_kompleks") return (s.kunci || []).join(", ") || "-";
      if (s.tipe === "benar_salah" || s.tipe === "menjodohkan")
        return Object.entries(s.kunci || {}).map(([k, v]) => `${k}-${v}`).join(", ") || "-";
      if (s.tipe === "isian") return (s.kunci || []).join(" / ");
      return s.kunci?.pedoman ? "(ada pedoman)" : "-";
    };

    function summary(valid, mode) {
      const base = mode === "replace" ? [] : list;
      const after = [...base, ...valid.map((r) => r.soal)];
      if (!CBT_KOMP.isSet(bank.komposisi)) return `<p class="note">Komposisi bank soal ini belum diatur.</p>`;
      const g = CBT_KOMP.gaps(bank.komposisi, after);
      return `<div style="display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:10px">
          <small>Setelah impor:</small><span class="komp-chips" style="margin:0">${CBT_KOMP.chips(bank.komposisi, after, { esc })}</span></div>
        ${g.length ? `<p class="note" style="color:#b45309;margin-top:6px">Belum sesuai komposisi: ${esc(g.join(", "))}. Boleh tetap disimpan; status "Siap" menunggu jumlahnya pas.</p>` : `<p class="note" style="color:#15803d;margin-top:6px">Jumlah soal pas dengan komposisi ✓</p>`}`;
    }

    async function handle(file) {
      drop.querySelector("[data-label]").textContent = `📄 ${file.name}`;
      result.innerHTML = `<div class="table-state">Membaca file...</div>`;
      saveBtn.disabled = true;
      try {
        ({ rows: parsed } = await analyse(file, bank));
      } catch (err) {
        result.innerHTML = `<div class="form-error show">${esc(err.message)}</div>`;
        return;
      }
      const valid = parsed.filter((r) => !r.errors.length);
      const nErr = parsed.length - valid.length;
      const per = ORDER.map((t) => [t, valid.filter((r) => r.soal.tipe === t).length]).filter(([, n]) => n);
      result.innerHTML = parsed.length
        ? `<div class="chips">
             <span class="chip">${parsed.length} soal terbaca</span>
             ${per.map(([t, n]) => `<span class="chip ok">${esc(CBT_KOMP.LABEL[t])}: ${n}</span>`).join("")}
             ${nErr ? `<span class="chip err">${nErr} salah (dilewati)</span>` : ""}
           </div>
           ${list.length
             ? `<div class="field" style="margin-top:12px"><label>Bank soal ini sudah berisi ${list.length} soal</label>
                 <div style="display:flex;gap:16px;flex-wrap:wrap">
                   <label class="field-check"><input type="radio" name="mode" value="append" checked /> Tambahkan di belakang (nomor ${list.length + 1} dst.)</label>
                   <label class="field-check"><input type="radio" name="mode" value="replace" /> Ganti semua soal lama</label>
                 </div></div>`
             : ""}
           <div data-sum>${summary(valid, "append")}</div>
           <div class="preview-wrap" style="margin-top:12px">
             <table class="data-table">
               <thead><tr><th>Baris</th><th>Jenis</th><th>Pertanyaan</th><th>Kunci</th><th>Keterangan</th></tr></thead>
               <tbody>${[...parsed]
                 .sort((a, b) => (b.errors.length ? 1 : 0) - (a.errors.length ? 1 : 0))
                 .map(
                   (r) => `<tr class="${r.errors.length ? "row-err" : ""}">
                     <td>${r.line}</td><td>${esc(r.soal.tipe ? CBT_KOMP.LABEL[r.soal.tipe] : r.jenis)}</td>
                     <td>${esc(strip(r.q)) || "-"}</td>
                     <td class="mono">${esc(r.errors.length ? "" : kunciText(r.soal))}</td>
                     <td class="msg">${r.errors.length ? esc(r.errors.join("; ")) : `<span class="chip ok">OK</span>`}</td>
                   </tr>`
                 )
                 .join("")}</tbody>
             </table>
           </div>`
        : `<div class="form-error show">File tidak berisi soal. Tulis soal di bawah baris judul kolom.</div>`;
      result.querySelectorAll('input[name="mode"]').forEach((r) => (r.onchange = () => (result.querySelector("[data-sum]").innerHTML = summary(valid, r.value))));
      saveBtn.disabled = !valid.length;
      saveBtn.textContent = valid.length ? `Simpan ${valid.length} soal` : "Simpan";
    }

    saveBtn.onclick = async () => {
      const valid = parsed.filter((r) => !r.errors.length);
      const mode = result.querySelector('input[name="mode"]:checked')?.value || "append";
      if (mode === "replace") {
        const ok = await confirmDialog({
          title: "Ganti semua soal lama?",
          message: `<b>${list.length} soal lama</b> di bank soal ini akan dihapus permanen, lalu diganti <b>${valid.length} soal</b> dari Excel.`,
          okText: "Hapus & Ganti"
        });
        if (!ok) return;
      }
      saveBtn.disabled = closeBtn.disabled = true;
      result.innerHTML = `<div class="progress"><div></div></div><small data-p>Menyimpan...</small>`;
      const bar = result.querySelector(".progress > div");
      const txt = result.querySelector("[data-p]");
      let done = 0;
      try {
        let start = list.reduce((n, s) => Math.max(n, s.nomor || 0), 0);
        if (mode === "replace") {
          txt.textContent = "Menghapus soal lama...";
          const { error } = await db.from("soal").delete().eq("bank_soal_id", bank.id);
          if (error) throw new Error(/foreign key|violates/i.test(error.message) ? "Soal lama sudah punya jawaban siswa, tidak bisa diganti. Pilih \"Tambahkan di belakang\"." : friendlyError(error, "soal"));
          start = 0;
        }
        for (let i = 0; i < valid.length; i += 50) {
          const chunk = valid.slice(i, i + 50).map((r, j) => ({ ...r.soal, bank_soal_id: bank.id, nomor: start + i + j + 1 }));
          const { error } = await db.from("soal").insert(chunk);
          if (error) throw new Error(friendlyError(error, "soal"));
          done += chunk.length;
          bar.style.width = `${Math.round((done / valid.length) * 100)}%`;
          txt.textContent = `Menyimpan ${done} dari ${valid.length}...`;
        }
        toast(`${done} soal berhasil diimpor.`);
        close();
        onDone?.();
      } catch (err) {
        closeBtn.disabled = false;
        result.innerHTML = `<div class="form-error show">${esc(err.message)}${done ? `<br>${done} soal sempat tersimpan.` : ""}</div>`;
        if (done || mode === "replace") onDone?.();
      }
    };
  }

  window.CBT_IMPOR_SOAL = { open, downloadTemplate };
})();
