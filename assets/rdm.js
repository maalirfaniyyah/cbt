// A-CBT — baca & isi template nilai RDM (Raport Digital Madrasah).
// Template RDM: tiap sheet berisi E2 "Kelas/Mapel" (mis. "X.A/Bahasa Inggris"),
// B2 nama penilaian, baris 7 dst: A No, B ID Siswa (tersembunyi, dari RDM),
// C NIS, D NISN, E Nama, F Nilai. Sheet dikunci password oleh RDM.
// Modul ini HANYA mengubah sel kolom F (Nilai); isi lain, kunci sheet, kolom
// ID, gaya, dan validasi dibiarkan apa adanya agar file bisa diimpor ke RDM.
(() => {
  const JSZIP_URL = "https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js";
  let zipPromise = null;
  function loadZip() {
    if (typeof window === "undefined") return Promise.resolve(globalThis.JSZip);
    zipPromise ||= new Promise((resolve, reject) => {
      if (window.JSZip) return resolve(window.JSZip);
      const s = document.createElement("script");
      s.src = JSZIP_URL;
      s.onload = () => resolve(window.JSZip);
      s.onerror = () => { zipPromise = null; reject(new Error("Gagal memuat modul ZIP. Periksa koneksi internet.")); };
      document.head.appendChild(s);
    });
    return zipPromise;
  }

  const unesc = (s) => String(s).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&amp;/g, "&");
  const attr = (tag, name) => { const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`)); return m ? unesc(m[1]) : null; };
  const teksT = (xml) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => unesc(m[1])).join("");
  const kolom = (ref) => ref.replace(/\d+/g, "");
  const nomorKolom = (k) => [...k].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);

  function bacaShared(xml) {
    if (!xml) return [];
    return [...xml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => teksT(m[1]));
  }

  // { "A7": "1", "C7": "260003", ... } untuk satu sheet
  function bacaSel(xml, shared) {
    const sel = {};
    for (const m of xml.matchAll(/<c\s([^>]*?)(\/>|>([\s\S]*?)<\/c>)/g)) {
      const tag = " " + m[1];
      const ref = attr(tag, "r");
      if (!ref) continue;
      const isi = m[3] || "";
      const t = attr(tag, "t");
      let v = null;
      if (t === "inlineStr") v = teksT(isi);
      else {
        const vm = isi.match(/<v>([\s\S]*?)<\/v>/);
        if (vm) v = t === "s" ? shared[+vm[1]] ?? "" : unesc(vm[1]);
      }
      if (v !== null) sel[ref] = String(v);
    }
    return sel;
  }

  async function baca(sumber, nama = "") {
    const JSZip = await loadZip();
    const zip = await JSZip.loadAsync(sumber);
    const wb = await zip.file("xl/workbook.xml")?.async("string");
    const rels = await zip.file("xl/_rels/workbook.xml.rels")?.async("string");
    if (!wb || !rels) throw new Error(`${nama || "File"} bukan file Excel (.xlsx) yang valid.`);
    const shared = bacaShared(await zip.file("xl/sharedStrings.xml")?.async("string"));
    const target = {};
    for (const m of rels.matchAll(/<Relationship\s([^>]*?)\/?>/g)) target[attr(" " + m[1], "Id")] = attr(" " + m[1], "Target");
    const sheets = [];
    for (const m of wb.matchAll(/<sheet\s([^>]*?)\/?>/g)) {
      const tag = " " + m[1];
      let path = target[attr(tag, "r:id")] || "";
      path = path.startsWith("/") ? path.slice(1) : "xl/" + path.replace(/^\.\//, "");
      const xml = await zip.file(path)?.async("string");
      if (!xml) continue;
      const sel = bacaSel(xml, shared);
      const km = (sel.E2 || "").trim();
      const p = km.indexOf("/");
      const baris = [];
      for (let r = 7; r < 1000; r++) {
        const nis = (sel[`C${r}`] || "").trim(), nisn = (sel[`D${r}`] || "").trim(), nm = (sel[`E${r}`] || "").trim();
        if (!nis && !nisn && !nm) break;
        baris.push({ r, id: sel[`B${r}`] || "", nis, nisn, nama: nm, nilai: sel[`F${r}`] ?? "" });
      }
      sheets.push({
        nama: attr(tag, "name"), path, judul: (sel.B2 || "").trim(), template: (sel.A1 || "").trim(),
        kelasMapel: km, kelas: p > 0 ? km.slice(0, p).trim() : "", mapel: p > 0 ? km.slice(p + 1).trim() : "",
        baris, rdm: (sel.B6 || "").trim().toLowerCase() === "id siswa" && (sel.F6 || "").trim().toLowerCase() === "nilai"
      });
    }
    return { nama, zip, sheets };
  }

  // nilai: Map(nomorBaris → angka 0..100). Mengembalikan jumlah sel yang ditulis.
  async function isiSheet(berkas, sheet, nilai, timpa = true) {
    const path = sheet.path;
    let xml = await berkas.zip.file(path).async("string");
    let ditulis = 0;
    xml = xml.replace(/<row\s([^>]*?)(\/>|>([\s\S]*?)<\/row>)/g, (utuh, atrRow, _akhir, isiRow) => {
      const r = Number(attr(" " + atrRow, "r"));
      if (!nilai.has(r)) return utuh;
      const v = nilai.get(r);
      if (v === null || v === undefined || Number.isNaN(v)) return utuh;
      const angka = Math.max(0, Math.min(100, Math.round(v)));
      const ref = `F${r}`;
      let isi = isiRow || "";
      const re = new RegExp(`<c\\s([^>]*?\\br="${ref}"[^>]*?)(\\/>|>([\\s\\S]*?)<\\/c>)`);
      const ada = isi.match(re);
      if (ada) {
        const lama = ada[3] && /<v>/.test(ada[3]);
        if (lama && !timpa) return utuh;
        const atr = ada[1].replace(/\s+t="[^"]*"/, "");
        isi = isi.replace(re, `<c ${atr}><v>${angka}</v></c>`);
      } else {
        const sel = `<c r="${ref}"><v>${angka}</v></c>`;
        const sesudah = [...isi.matchAll(/<c\s[^>]*?\br="([A-Z]+)\d+"/g)].find((c) => nomorKolom(c[1]) > 6);
        isi = sesudah ? isi.slice(0, sesudah.index) + sel + isi.slice(sesudah.index) : isi + sel;
      }
      ditulis++;
      return `<row ${atrRow}>${isi}</row>`;
    });
    berkas.zip.file(path, xml);
    return ditulis;
  }

  async function simpan(berkas, jenis = "blob") {
    return berkas.zip.generateAsync({ type: jenis, compression: "DEFLATE", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  }

  // pencocokan nama kelas/mapel RDM ↔ CBT
  const norm = (s) => String(s || "").toUpperCase().normalize("NFKD").replace(/[^A-Z0-9]/g, "");
  const digit = (s) => String(s || "").replace(/\D/g, "");
  function cocokNama(nama, daftar, ambil = (x) => x.nama) {
    const n = norm(nama);
    if (!n) return null;
    return daftar.find((x) => norm(ambil(x)) === n)
      || daftar.find((x) => { const a = norm(ambil(x)); return a && (a.includes(n) || n.includes(a)); })
      || null;
  }
  // cari siswa CBT untuk baris RDM: NISN, lalu NIS
  function cariSiswa(baris, siswa) {
    const nisn = digit(baris.nisn), nis = digit(baris.nis);
    const tanpaNol = (s) => s.replace(/^0+/, "");
    return (nisn && (siswa.find((s) => digit(s.nisn) === nisn) || siswa.find((s) => digit(s.nisn) && tanpaNol(digit(s.nisn)) === tanpaNol(nisn))))
      || (nis && siswa.find((s) => digit(s.nis) === nis))
      || null;
  }

  const api = { baca, isiSheet, simpan, cocokNama, cariSiswa, loadZip, _bacaSel: bacaSel, _bacaShared: bacaShared, _norm: norm };
  if (typeof window !== "undefined") window.CBT_RDM = api;
  else globalThis.CBT_RDM = api;
})();
