// Komposisi bank soal: target jumlah soal + bobot nilai (%) per tipe.
// Dipakai banksoal.html (form & daftar) dan soal.html (progres & status).
(() => {
  const TIPE = [
    { k: "pg", label: "Pilihan Ganda", short: "PG", cls: "k-pg" },
    { k: "pg_kompleks", label: "PG Kompleks", short: "PGK", cls: "k-pgk" },
    { k: "benar_salah", label: "Benar / Salah", short: "B/S", cls: "k-bs" },
    { k: "menjodohkan", label: "Menjodohkan", short: "Jodoh", cls: "k-jodoh" },
    { k: "isian", label: "Isian Singkat", short: "Isian", cls: "k-isian" },
    { k: "essay", label: "Uraian / Essay", short: "Essay", cls: "k-essay" }
  ];
  const LABEL = Object.fromEntries(TIPE.map((t) => [t.k, t.label]));

  // {pg:{jml,bobot}, ...} lengkap untuk semua tipe
  function norm(komp) {
    const out = {};
    TIPE.forEach(({ k }) => {
      const v = komp?.[k] || {};
      out[k] = { jml: Math.max(0, Number(v.jml) || 0), bobot: Math.max(0, Number(v.bobot) || 0) };
    });
    return out;
  }

  const isSet = (komp) => TIPE.some(({ k }) => (komp?.[k]?.jml || 0) > 0);

  function totals(komp) {
    const n = norm(komp);
    return TIPE.reduce((a, { k }) => ({ jml: a.jml + n[k].jml, bobot: a.bobot + n[k].bobot }), { jml: 0, bobot: 0 });
  }

  function counts(soalList) {
    const c = Object.fromEntries(TIPE.map(({ k }) => [k, 0]));
    (soalList || []).forEach((s) => (c[s.tipe] = (c[s.tipe] || 0) + 1));
    return c;
  }

  // pesan kesalahan komposisi ("" = valid)
  function validate(komp) {
    const n = norm(komp);
    if (!isSet(n)) return "Isi jumlah soal minimal untuk satu tipe.";
    for (const { k, label } of TIPE) {
      if (n[k].jml > 0 && n[k].bobot <= 0) return `Bobot ${label} belum diisi.`;
      if (n[k].jml === 0 && n[k].bobot > 0) return `${label} punya bobot tapi jumlah soalnya 0.`;
    }
    const b = Math.round(totals(n).bobot * 100) / 100;
    if (b !== 100) return `Total bobot harus 100%, sekarang ${b}%.`;
    return "";
  }

  // daftar kekurangan/kelebihan soal dibanding target
  function gaps(komp, soalList) {
    const n = norm(komp);
    const c = counts(soalList);
    const out = [];
    TIPE.forEach(({ k, label }) => {
      if (c[k] < n[k].jml) out.push(`${label} kurang ${n[k].jml - c[k]}`);
      else if (c[k] > n[k].jml) out.push(`${label} lebih ${c[k] - n[k].jml}`);
    });
    return out;
  }

  // chip progres: "PG 20/30"
  function chips(komp, soalList, { esc = (s) => s } = {}) {
    const n = norm(komp);
    const c = counts(soalList);
    return TIPE.filter(({ k }) => n[k].jml > 0 || c[k] > 0)
      .map(({ k, short, label, cls }) => {
        const state = c[k] === n[k].jml ? "ok" : c[k] > n[k].jml ? "over" : "";
        return `<span class="komp-chip ${cls} ${state}" title="${esc(label)}: ${c[k]} dari ${n[k].jml} soal, bobot ${n[k].bobot}%">${short} ${c[k]}/${n[k].jml}</span>`;
      })
      .join("");
  }

  window.CBT_KOMP = { TIPE, LABEL, norm, isSet, totals, counts, validate, gaps, chips };
})();
