// A-CBT — impor biodata guru dari Excel (halaman Data Umum → Guru).
// Akun login TIDAK dibuat di sini; aktivasi akun ada di User Management → Guru.
// Butuh: supabase-client.js (CBT_AUTH) + crud.js (CBT_CRUD).
(() => {
  const XLSX_URL = "https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js";
  const HEAD = ["No", "NUPTK", "NIP", "NAMA", "JENIS KELAMIN", "Tempat Lahir", "Tgl Lahir (dd-mm-yyyy)", "Pendidikan Terakhir"];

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

  const norm = (s) => String(s ?? "").trim().replace(/\s+/g, " ").toUpperCase();
  const pad = (n) => String(n).padStart(2, "0");

  function headerKey(h) {
    const k = String(h).toLowerCase().replace(/[^a-z]/g, "");
    if (k === "nuptk") return "nuptk";
    if (k === "nip") return "nip";
    if (["nama", "namaguru", "namalengkap"].includes(k)) return "nama";
    if (["jeniskelamin", "jk", "lp"].includes(k)) return "jk";
    if (k === "tempatlahir") return "tempat";
    if (k.startsWith("tgllahir") || k.startsWith("tanggallahir")) return "tgl";
    if (k.startsWith("pendidikan")) return "pendidikan";
    return null;
  }

  function cleanId(v, label, errors) {
    let s = String(v ?? "").trim();
    if (s === "" || s === "-") return null;
    if (/e\+/i.test(s)) {
      errors.push(`${label} terbaca sebagai angka (${s}). Ubah kolom ${label} di Excel menjadi Teks lalu ketik ulang`);
      return null;
    }
    s = s.replace(/[\s'.-]/g, "");
    if (!/^\d+$/.test(s)) {
      errors.push(`${label} harus berupa angka`);
      return null;
    }
    return s;
  }

  function parseJk(v) {
    const s = norm(v);
    if (["L", "LAKI-LAKI", "LAKI LAKI", "LAKI", "PRIA"].includes(s)) return "L";
    if (["P", "PEREMPUAN", "WANITA"].includes(s)) return "P";
    return null;
  }

  function parseDate(raw, text, errors) {
    if (raw instanceof Date && !isNaN(raw)) return `${raw.getFullYear()}-${pad(raw.getMonth() + 1)}-${pad(raw.getDate())}`;
    const s = String(text ?? "").trim();
    if (!s || s === "-") return null;
    let d, m, y;
    let r = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
    if (r) [, d, m, y] = r;
    else if ((r = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) [, y, m, d] = r;
    else {
      errors.push(`Tanggal lahir "${s}" tidak dikenal (pakai dd-mm-yyyy)`);
      return null;
    }
    const dt = new Date(Number(y), Number(m) - 1, Number(d));
    if (dt.getMonth() !== Number(m) - 1 || dt.getDate() !== Number(d)) {
      errors.push(`Tanggal lahir "${s}" tidak valid`);
      return null;
    }
    return `${y}-${pad(m)}-${pad(d)}`;
  }

  // Cocokkan dengan guru lama: NUPTK → NIP → NIP lama berisi NUPTK → nama (bila unik).
  function findExisting(rows, r) {
    return (
      (r.nuptk && rows.find((g) => g.nuptk === r.nuptk)) ||
      (r.nip && rows.find((g) => g.nip === r.nip)) ||
      (r.nuptk && rows.find((g) => !g.nuptk && g.nip === r.nuptk)) ||
      (() => {
        const same = rows.filter((g) => norm(g.nama) === norm(r.nama) && !g.nuptk);
        return same.length === 1 ? same[0] : null;
      })()
    );
  }

  async function analyse(file, rows) {
    const XLSX = await loadXlsx();
    const wb = XLSX.read(await file.arrayBuffer(), { cellDates: true });
    const ws = wb.Sheets[wb.SheetNames[0]];
    const text = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: "" });
    const raw = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: "" });

    const headIdx = text.findIndex((row) => row.some((c) => headerKey(c) === "nama"));
    if (headIdx < 0) throw new Error("Kolom 'NAMA' tidak ditemukan. Gunakan template impor guru.");
    const cols = text[headIdx].map(headerKey);
    const col = (k) => cols.indexOf(k);
    const seen = { nuptk: new Set(), nip: new Set() };
    const out = [];

    text.slice(headIdx + 1).forEach((row, i) => {
      if (row.every((c) => String(c).trim() === "")) return;
      const rawRow = raw[headIdx + 1 + i] || [];
      const get = (k) => (col(k) < 0 ? "" : String(row[col(k)] ?? "").trim());
      const errors = [];

      const nama = get("nama").replace(/\s+/g, " ");
      if (!nama) errors.push("Nama kosong");
      const jkRaw = get("jk");
      const jk = jkRaw ? parseJk(jkRaw) : null;
      if (jkRaw && !jk) errors.push(`Jenis kelamin "${jkRaw}" tidak dikenal (isi L/P)`);
      const nuptk = cleanId(get("nuptk"), "NUPTK", errors);
      const nip = cleanId(get("nip"), "NIP", errors);
      if (nuptk && seen.nuptk.has(nuptk)) errors.push("NUPTK ganda di file");
      if (nip && seen.nip.has(nip)) errors.push("NIP ganda di file");
      nuptk && seen.nuptk.add(nuptk);
      nip && seen.nip.add(nip);
      const tgl = parseDate(rawRow[col("tgl")], get("tgl"), errors);
      const existing = nama ? findExisting(rows, { nuptk, nip, nama }) : null;

      out.push({
        line: headIdx + i + 2,
        nama, jk, nuptk, nip, tgl,
        tempat: get("tempat") || null,
        pendidikan: get("pendidikan") || null,
        existing, errors,
        status: errors.length ? "err" : existing ? "upd" : "new"
      });
    });
    return out;
  }

  async function downloadTemplate() {
    try {
      const XLSX = await loadXlsx();
      const ws = XLSX.utils.aoa_to_sheet([
        HEAD,
        [1, "5547766667110022", "320229150288000300", "CONTOH NAMA GURU, S.Pd", "L", "Sukabumi", "15-02-1988", "Sarjana (S1)"]
      ]);
      ws["!cols"] = [{ wch: 4 }, { wch: 19 }, { wch: 21 }, { wch: 32 }, { wch: 14 }, { wch: 14 }, { wch: 20 }, { wch: 20 }];
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "Guru");
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.aoa_to_sheet([
          ["Petunjuk pengisian"],
          ["1. NUPTK dan NIP ketik sebagai TEKS (format sel Text) agar angka tidak dibulatkan Excel."],
          ["2. NUPTK dipakai sebagai username login guru. Bila NUPTK kosong, NIP yang dipakai. Isi '-' bila tidak ada."],
          ["3. Jenis kelamin: L atau P. Tanggal lahir: dd-mm-yyyy (contoh 15-02-1988)."],
          ["4. Guru yang sudah ada (NUPTK/NIP sama) akan diperbarui datanya."],
          ["5. Akun login diaktifkan terpisah di menu User Management > Guru."]
        ]),
        "Petunjuk"
      );
      XLSX.writeFile(wb, "template-impor-guru.xlsx");
    } catch (err) {
      CBT_CRUD.toast(err.message, true);
    }
  }

  const STATUS = { new: ["ok", "Guru baru"], upd: ["upd", "Perbarui data"], err: ["err", "Salah (dilewati)"] };

  function open(api) {
    const { createModal, toast, esc, friendlyError } = CBT_CRUD;
    const db = CBT_AUTH.db;
    const m = createModal();
    m.el.querySelector(".modal").classList.add("modal-wide");
    m.head.textContent = "Impor Data Guru dari Excel";
    m.body.innerHTML = `
      <ol class="import-steps">
        <li><a href="#" data-act="tpl">Unduh template Excel</a> (kolom: No, NUPTK, NIP, NAMA, JENIS KELAMIN, Tempat Lahir, Tgl Lahir, Pendidikan Terakhir).</li>
        <li>Pilih file di bawah. Data dicek dulu sebelum disimpan.</li>
        <li>Akun login guru diaktifkan di <b>User Management → Guru</b>.</li>
      </ol>
      <label class="file-drop">
        <input type="file" accept=".xlsx,.xls,.csv" />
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
      downloadTemplate();
    };
    closeBtn.onclick = () => {
      m.close();
      setTimeout(() => m.el.remove(), 300);
    };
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

    async function handle(file) {
      drop.querySelector("[data-label]").textContent = `📄 ${file.name}`;
      result.innerHTML = `<div class="table-state">Membaca file...</div>`;
      saveBtn.disabled = true;
      try {
        parsed = await analyse(file, api.getRows());
      } catch (err) {
        result.innerHTML = `<div class="form-error show">${esc(err.message)}</div>`;
        return;
      }
      const n = (s) => parsed.filter((r) => r.status === s).length;
      const valid = parsed.length - n("err");
      const order = { err: 0, new: 1, upd: 2 };
      const sorted = [...parsed].sort((a, b) => order[a.status] - order[b.status] || a.line - b.line);
      result.innerHTML = parsed.length
        ? `<div class="chips">
             <span class="chip">${parsed.length} baris</span>
             <span class="chip ok">${n("new")} guru baru</span>
             <span class="chip upd">${n("upd")} diperbarui</span>
             <span class="chip err">${n("err")} salah (dilewati)</span>
           </div>
           <div class="preview-wrap" style="margin-top:12px">
             <table class="data-table">
               <thead><tr><th>Baris</th><th>Status</th><th>Nama</th><th>NUPTK</th><th>NIP</th><th>L/P</th><th>Tgl Lahir</th><th>Keterangan</th></tr></thead>
               <tbody>${sorted
                 .map((r) => {
                   const [cls, label] = STATUS[r.status];
                   const ket = r.errors.length
                     ? r.errors.join("; ")
                     : [r.existing ? `Cocok dengan data lama: ${r.existing.nama}` : "", !r.nuptk && !r.nip ? "Tanpa NUPTK/NIP: belum bisa diberi akun" : ""]
                         .filter(Boolean)
                         .join(" • ");
                   return `<tr class="${r.status === "err" ? "row-err" : ""}">
                     <td>${r.line}</td>
                     <td><span class="chip ${cls}">${label}</span></td>
                     <td>${esc(r.nama)}</td>
                     <td class="mono">${esc(r.nuptk || "-")}</td>
                     <td class="mono">${esc(r.nip || "-")}</td>
                     <td>${esc(r.jk || "-")}</td>
                     <td>${esc(r.tgl ? r.tgl.split("-").reverse().join("-") : "-")}</td>
                     <td class="msg">${esc(ket)}</td>
                   </tr>`;
                 })
                 .join("")}</tbody>
             </table>
           </div>`
        : `<div class="form-error show">File tidak berisi data guru.</div>`;
      saveBtn.disabled = !valid;
      saveBtn.textContent = valid ? `Simpan ${valid} guru` : "Simpan";
    }

    saveBtn.onclick = async () => {
      const todo = parsed.filter((r) => r.status !== "err");
      const fails = [];
      let done = 0;
      saveBtn.disabled = closeBtn.disabled = true;
      result.innerHTML = `<div class="progress"><div></div></div><small data-p>Menyimpan 0 dari ${todo.length}...</small>`;
      const bar = result.querySelector(".progress > div");
      const txt = result.querySelector("[data-p]");

      async function saveOne(r) {
        const data = {
          nama: r.nama, nuptk: r.nuptk, nip: r.nip, jk: r.jk,
          tempat_lahir: r.tempat, tgl_lahir: r.tgl, pendidikan: r.pendidikan
        };
        const { error } = r.existing
          ? await db.from("guru").update(data).eq("id", r.existing.id)
          : await db.from("guru").insert({ ...data, aktif: true });
        if (error) throw new Error(friendlyError(error, "guru"));
      }

      for (let i = 0; i < todo.length; i += 5) {
        await Promise.all(
          todo.slice(i, i + 5).map(async (r) => {
            try {
              await saveOne(r);
            } catch (err) {
              fails.push(`Baris ${r.line} (${r.nama}): ${err.message}`);
            }
            done += 1;
            bar.style.width = `${Math.round((done / todo.length) * 100)}%`;
            txt.textContent = `Menyimpan ${done} dari ${todo.length}...`;
          })
        );
      }
      closeBtn.disabled = false;
      saveBtn.textContent = "Selesai";
      result.innerHTML = `
        <div class="chips">
          <span class="chip ok">${todo.length - fails.length} guru tersimpan</span>
          ${fails.length ? `<span class="chip err">${fails.length} gagal</span>` : ""}
        </div>
        ${fails.length ? `<div class="form-error show" style="margin-top:12px">${fails.map(esc).join("<br>")}</div>` : ""}
        <p class="note" style="margin-top:12px">Langkah berikutnya: aktifkan akun login di <a href="/user-guru.html">User Management → Guru</a>.</p>`;
      toast(fails.length ? `Impor selesai, ${fails.length} gagal.` : "Impor data guru selesai.", Boolean(fails.length));
      api.reload();
    };
  }

  window.CBT_IMPOR_GURU = { open, downloadTemplate };
})();
