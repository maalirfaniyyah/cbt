// =====================================================================
// A-CBT — Server Ujian lokal (offline di lab)
//   Jalan di laptop operator (Node.js portable + SQLite bawaan Node).
//   Siswa membuka http://<ip-laptop>:<port> lewat WiFi/LAN lab dan memakai
//   halaman ujian yang SAMA dengan versi online (ujian-siswa.html).
//
//   Alur: operator login (akun operator online) → unduh paket jadwal →
//   ujian berjalan tanpa internet → hasil dikirim ke online otomatis saat
//   ada internet (atau tombol "Kirim hasil sekarang").
//   Paket tidak berisi kunci jawaban; penilaian dihitung di online.
// =====================================================================
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { spawn } from "node:child_process";

const VERSI = "1.1.1";
const APP = path.dirname(fileURLToPath(import.meta.url));
const WEB = process.env.CBT_WEB || (fs.existsSync(path.join(APP, "web", "ujian-siswa.html")) ? path.join(APP, "web") : path.join(APP, ".."));
const DATA = process.env.CBT_DATA || (WEB === path.join(APP, "web") ? path.join(APP, "..", "data") : path.join(APP, "data"));
const GAMBAR = path.join(DATA, "gambar");
fs.mkdirSync(GAMBAR, { recursive: true });

// koneksi online: dibaca dari supabase-config.js (publishable key, bukan rahasia)
const SUPA = (() => {
  const t = fs.readFileSync(path.join(WEB, "supabase-config.js"), "utf8");
  return { url: process.env.CBT_SUPA_URL || t.match(/url:\s*"([^"]+)"/)[1], key: t.match(/publishableKey:\s*"([^"]+)"/)[1] };
})();
const USERNAME_DOMAIN = "guru.acbt.local";
const TOKEN_MENIT = 30;            // token berganti tiap 30 menit (keputusan Amed)
const TOKEN_LAMA_MENIT = 5;        // token sebelumnya masih diterima 5 menit sesudah berganti
const SYNC_DETIK = 60;

// ---------------------------------------------------------------- database
const db = new DatabaseSync(path.join(DATA, "server-ujian.db"));
db.exec(`
  pragma journal_mode = wal;
  pragma synchronous = normal;
  create table if not exists kv (k text primary key, v text);
  create table if not exists hasil (
    id integer primary key autoincrement, ujian_id integer not null, siswa_id integer not null,
    status text not null, mulai integer, selesai integer, batas integer, perangkat text,
    urutan text not null default '[]', diperbarui integer,
    ubah integer not null default 1, terkirim integer not null default 0, catatan text,
    unique (ujian_id, siswa_id));
  create table if not exists jawaban (
    hasil_id integer not null, soal_id integer not null, jawaban text, ragu integer not null default 0,
    primary key (hasil_id, soal_id));
  create table if not exists sesi (token_hash text primary key, siswa_id integer not null, perangkat text not null,
    dibuat integer not null, terakhir integer not null);
  create table if not exists gagal (nisn text not null, waktu integer not null);
  create table if not exists log (waktu integer not null, pesan text not null);
`);
const q = (sql) => db.prepare(sql);
const kvGet = (k, d = null) => { const r = q("select v from kv where k = ?").get(k); return r ? JSON.parse(r.v) : d; };
const kvSet = (k, v) => q("insert into kv (k, v) values (?, ?) on conflict (k) do update set v = excluded.v").run(k, JSON.stringify(v));
const catat = (pesan) => { q("insert into log (waktu, pesan) values (?, ?)").run(Date.now(), pesan); console.log(new Date().toLocaleTimeString("id-ID"), pesan); };
const tx = (f) => { db.exec("begin"); try { const r = f(); db.exec("commit"); return r; } catch (e) { db.exec("rollback"); throw e; } };

const CFG = Object.assign({ port: 8080, nama: os.hostname() }, kvGet("config", {}));
if (process.env.CBT_PORT) CFG.port = Number(process.env.CBT_PORT);

// ---------------------------------------------------------------- paket (di memori)
let PK = null;
function muatPaket() {
  const p = kvGet("paket");
  if (!p) { PK = null; return; }
  PK = {
    raw: p,
    ujian: new Map(p.ujian.map((u) => [u.id, { ...u, soalMap: new Map(u.soal.map((s) => [s.id, s])), selesaiOnline: new Set(u.selesai_online || []) }])),
    siswa: new Map(p.siswa.map((s) => [s.id, s])),
    nisn: new Map(p.siswa.map((s) => [String(s.nisn).trim(), s])),
    peserta: new Map(p.peserta.map((x) => [x.siswa_id, x])),
    kelas: new Map(p.kelas.map((k) => [k.id, k])),
    ruang: new Map(p.ruang.map((r) => [r.id, r])),
    sesi: new Map(p.sesi.map((s) => [s.id, s]))
  };
}
function gabungPaket(baru) {
  const lama = kvGet("paket") || { ujian: [], siswa: [], peserta: [], kelas: [], ruang: [], sesi: [] };
  const per = (arr, key = "id") => new Map(arr.map((x) => [x[key], x]));
  const m = (a, b, key) => [...new Map([...per(a, key), ...per(b, key)]).values()];
  const hasil = {
    diunduh: baru.diunduh, periode: baru.periode, sekolah: baru.sekolah,
    ujian: m(lama.ujian, baru.ujian).sort((a, b) => a.tanggal.localeCompare(b.tanggal) || (a.jam_ke || 1) - (b.jam_ke || 1) || a.id - b.id),
    siswa: m(lama.siswa, baru.siswa), peserta: m(lama.peserta, baru.peserta, "siswa_id"),
    kelas: m(lama.kelas, baru.kelas), ruang: m(lama.ruang, baru.ruang), sesi: m(lama.sesi, baru.sesi)
  };
  kvSet("paket", hasil);
  muatPaket();
}
muatPaket();

// ---------------------------------------------------------------- waktu & token
const WIB = 7 * 3600e3;
const hariWIB = (t = Date.now()) => new Date(t + WIB).toISOString().slice(0, 10);
const jamWIB = (t) => new Date(t + WIB).toISOString().slice(11, 16);
const pada = (tgl, jam) => Date.parse(`${tgl}T${String(jam).slice(0, 5)}:00+07:00`);
const iso = (t) => (t == null ? null : new Date(t).toISOString());

function waktuUjian(u, siswaId) {
  if (u.harian) {
    const mulai = pada(u.tanggal, "00:00");
    return { mulai, akhir: mulai + 86400e3, harian: true };
  }
  let mulai;
  if (u.jam_mulai) mulai = pada(u.tanggal, u.jam_mulai);
  else {
    const p = PK.peserta.get(siswaId);
    const se = p && PK.sesi.get(p.sesi_id);
    if (!se) return { mulai: null, akhir: null, harian: false };
    mulai = pada(u.tanggal, se.jam_mulai) + (u.offset || 0) * 60e3;
  }
  return { mulai, akhir: mulai + u.durasi * 60e3, harian: false };
}

const HURUF_TOKEN = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const buatKode = () => Array.from(crypto.randomBytes(6), (b) => HURUF_TOKEN[b % HURUF_TOKEN.length]).join("");
function token(paksa = false) {
  let t = kvGet("token");
  const now = Date.now();
  if (!t || paksa || now >= t.berikut) {
    // token sebelumnya tetap diterima sebentar, kecuali server lama mati (token sudah basi)
    const lama = t && (paksa || now - t.berikut < TOKEN_MENIT * 60e3) ? t.kode : null;
    t = { kode: buatKode(), dibuat: now, berikut: now + TOKEN_MENIT * 60e3, lama, lama_sampai: now + TOKEN_LAMA_MENIT * 60e3 };
    kvSet("token", t);
  }
  return t;
}
function gantiToken() {
  return token(true);
}
function tokenCocok(kode) {
  const t = token();
  const k = String(kode || "").trim().toUpperCase();
  return k !== "" && (k === t.kode || (t.lama && k === t.lama && Date.now() < t.lama_sampai));
}

// ---------------------------------------------------------------- bantu siswa
const gagalJ = (pesan, relogin = false) => ({ ok: false, pesan, relogin });
const hashTok = (t) => crypto.createHash("sha256").update(String(t || "")).digest("hex");
function sesiSiswa(tok) {
  const r = q("select * from sesi where token_hash = ?").get(hashTok(tok));
  if (!r || r.terakhir < Date.now() - 12 * 3600e3) return null;
  if (r.terakhir < Date.now() - 60e3) q("update sesi set terakhir = ? where token_hash = ?").run(Date.now(), r.token_hash);
  return r;
}
const naik = (id) => q("update hasil set ubah = ubah + 1 where id = ?").run(id);
function selesaikan(h, waktu) {
  q("update hasil set status = 'selesai', selesai = ?, ubah = ubah + 1 where id = ? and status <> 'selesai'").run(waktu, h.id);
}
function tutupKadaluarsa(siswaId = null) {
  const rows = siswaId == null
    ? q("select * from hasil where status = 'mengerjakan' and batas < ?").all(Date.now() - 120e3)
    : q("select * from hasil where status = 'mengerjakan' and batas < ? and siswa_id = ?").all(Date.now() - 120e3, siswaId);
  rows.forEach((h) => selesaikan(h, h.batas));
}
const kelasNama = (s) => PK.kelas.get(s.kelas_id)?.nama || null;
// nama & logo madrasah: dari paket; sebelum ada paket, dari profil sekolah yang diambil saat login online
const sekolahInfo = () => {
  const k = kvGet("sekolah") || {};
  return { nama: PK?.raw.sekolah?.nama || k.nama || "A-CBT", logo: PK?.raw.sekolah?.logo || k.logo || null };
};
async function ambilSekolah() {
  try {
    const r = await online("/rest/v1/sekolah?select=nama,logo&id=eq.1", { method: "GET" });
    if (Array.isArray(r) && r[0]) kvSet("sekolah", { nama: r[0].nama || null, logo: r[0].logo || null });
  } catch (_) { /* tidak wajib */ }
}
// logo (data:image/...) → berkas gambar untuk ikon tab browser
function kirimLogo(res) {
  const m = String(sekolahInfo().logo || "").match(/^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i);
  if (!m) { res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }); return res.end("Belum ada logo"); }
  const buf = Buffer.from(m[2], "base64");
  res.writeHead(200, { "Content-Type": m[1], "Content-Length": buf.length, "Cache-Control": "no-cache" });
  res.end(buf);
}
const acak = (arr) => { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const TIPE_URUT = ["pg", "pg_kompleks", "benar_salah", "menjodohkan", "isian", "essay"];
const terisi = (j) => j != null && j !== "" && !(Array.isArray(j) && !j.length) && !(typeof j === "object" && !Array.isArray(j) && !Object.keys(j).length);

// ---------------------------------------------------------------- RPC siswa (bentuk sama dengan online)
const RPC = {
  siswa_login({ p_nisn, p_password, p_perangkat }) {
    const nisn = String(p_nisn || "").trim();
    if (!nisn || !p_password) return gagalJ("NISN dan password wajib diisi.");
    if (String(p_perangkat || "").length < 8 || String(p_perangkat).length > 100) return gagalJ("Perangkat tidak dikenali. Muat ulang halaman lalu coba lagi.");
    if (!PK) return gagalJ("Server Ujian belum berisi paket ujian. Hubungi operator.");
    q("delete from gagal where waktu < ?").run(Date.now() - 86400e3);
    if (q("select count(*) n from gagal where nisn = ? and waktu > ?").get(nisn, Date.now() - 15 * 60e3).n >= 10)
      return gagalJ("Terlalu banyak percobaan yang salah. Tunggu 15 menit atau hubungi pengawas.");
    const s = PK.nisn.get(nisn);
    if (!s || s.password !== String(p_password).trim()) {
      q("insert into gagal (nisn, waktu) values (?, ?)").run(nisn, Date.now());
      return gagalJ("NISN atau password salah.");
    }
    if (q("select 1 from hasil where siswa_id = ? and status = 'mengerjakan' and batas > ? and perangkat is not null and perangkat <> ?").get(s.id, Date.now(), p_perangkat))
      return gagalJ("Akun ini sedang dipakai ujian di perangkat lain. Minta pengawas untuk me-reset login Anda.");
    const tok = crypto.randomBytes(32).toString("hex");
    tx(() => {
      q("delete from sesi where siswa_id = ?").run(s.id);
      q("delete from gagal where nisn = ?").run(nisn);
      q("insert into sesi (token_hash, siswa_id, perangkat, dibuat, terakhir) values (?, ?, ?, ?, ?)").run(hashTok(tok), s.id, p_perangkat, Date.now(), Date.now());
    });
    return { ok: true, token: tok, nama: s.nama, nisn: s.nisn, kelas: kelasNama(s) };
  },

  siswa_logout({ p_token }) {
    q("delete from sesi where token_hash = ?").run(hashTok(p_token));
    return { ok: true };
  },

  siswa_daftar_ujian({ p_token }) {
    const r = sesiSiswa(p_token);
    const s = r && PK?.siswa.get(r.siswa_id);
    if (!s) return gagalJ("Sesi login berakhir. Silakan login lagi.", true);
    tutupKadaluarsa(s.id);
    const hari = hariWIB();
    const ujian = [...PK.ujian.values()]
      .filter((u) => u.tanggal === hari && u.kelas_ids.includes(s.kelas_id))
      .map((u) => {
        const w = waktuUjian(u, s.id);
        const h = q("select status, batas from hasil where ujian_id = ? and siswa_id = ?").get(u.id, s.id);
        return {
          id: u.id, mapel: u.mapel, jenis: u.jenis, durasi: u.durasi, jumlah: u.soal.length,
          mulai: iso(w.mulai), akhir: iso(w.akhir), harian: w.harian, pakai_token: u.pakai_token, siap: true,
          status: u.selesaiOnline.has(s.id) ? "selesai" : h?.status || "belum", batas: iso(h?.batas)
        };
      })
      .sort((a, b) => (a.mulai || "~").localeCompare(b.mulai || "~") || a.id - b.id);
    return { ok: true, sekarang: iso(Date.now()), siswa: { nama: s.nama, nisn: s.nisn, kelas: kelasNama(s) }, sekolah: sekolahInfo(), ujian };
  },

  siswa_mulai({ p_token, p_ujian_id, p_kode }) {
    const r = sesiSiswa(p_token);
    const s = r && PK?.siswa.get(r.siswa_id);
    if (!s) return gagalJ("Sesi login berakhir. Silakan login lagi.", true);
    const u = PK.ujian.get(Number(p_ujian_id));
    if (!u || u.tanggal !== hariWIB() || !u.kelas_ids.includes(s.kelas_id)) return gagalJ("Ujian ini tidak tersedia untuk Anda hari ini.");
    if (u.selesaiOnline.has(s.id)) return gagalJ("Anda sudah menyelesaikan ujian ini.");
    const w = waktuUjian(u, s.id);
    if (w.mulai == null) return gagalJ("Anda belum diatur ruang/sesi ujian. Hubungi operator.");
    const tokOk = !u.pakai_token || tokenCocok(p_kode);
    const now = Date.now();
    let h = q("select * from hasil where ujian_id = ? and siswa_id = ?").get(u.id, s.id);
    if (h && h.status === "selesai") return gagalJ("Anda sudah menyelesaikan ujian ini.");
    if (h && h.status === "mengerjakan") {
      if (h.batas < now) { selesaikan(h, h.batas); return gagalJ("Waktu ujian Anda sudah habis."); }
      if (h.perangkat && h.perangkat !== r.perangkat) return gagalJ("Ujian ini sedang dikerjakan di perangkat lain. Minta pengawas untuk me-reset login Anda.");
      if (!h.perangkat) {
        if (!tokOk) return gagalJ("Token salah.");
        q("update hasil set perangkat = ? where id = ?").run(r.perangkat, h.id);
      }
    } else {
      if (now < w.mulai) return gagalJ(`Ujian belum dimulai. Mulai pukul ${jamWIB(w.mulai)}.`);
      if (now >= w.akhir) return gagalJ("Waktu ujian ini sudah berakhir.");
      if (!tokOk) return gagalJ("Token salah.");
      if (!u.soal.length) return gagalJ("Bank soal ini belum berisi soal.");
      const soal = u.acak_soal
        ? TIPE_URUT.flatMap((t) => acak(u.soal.filter((x) => x.tipe === t))).concat(u.soal.filter((x) => !TIPE_URUT.includes(x.tipe)))
        : [...u.soal].sort((a, b) => a.nomor - b.nomor);
      const urutan = soal.map((x) => ({
        s: x.id,
        o: u.acak_opsi && ["pg", "pg_kompleks"].includes(x.tipe) && Array.isArray(x.opsi) ? acak(x.opsi.map((o) => o.kode))
          : x.tipe === "menjodohkan" && Array.isArray(x.opsi?.kanan) ? acak(x.opsi.kanan.map((o) => o.kode)) : null
      }));
      const batas = w.harian ? Math.min(now + u.durasi * 60e3, w.akhir) : w.akhir;
      q(`insert into hasil (ujian_id, siswa_id, status, mulai, batas, perangkat, urutan, diperbarui) values (?, ?, 'mengerjakan', ?, ?, ?, ?, ?)
         on conflict (ujian_id, siswa_id) do update set status = 'mengerjakan', mulai = excluded.mulai, batas = excluded.batas,
           perangkat = excluded.perangkat, urutan = excluded.urutan, ubah = ubah + 1`)
        .run(u.id, s.id, now, batas, r.perangkat, JSON.stringify(urutan), now);
    }
    h = q("select * from hasil where ujian_id = ? and siswa_id = ?").get(u.id, s.id);
    const urutan = JSON.parse(h.urutan);
    const jawaban = {};
    q("select soal_id, jawaban, ragu from jawaban where hasil_id = ?").all(h.id).forEach((j) => { jawaban[j.soal_id] = { j: JSON.parse(j.jawaban), r: Boolean(j.ragu) }; });
    return {
      ok: true, hasil_id: h.id, batas: iso(h.batas), sekarang: iso(now), bahasa: u.bahasa || "id", mapel: u.mapel, jenis: u.jenis,
      soal: urutan.map((e) => { const x = u.soalMap.get(e.s); return x && { id: x.id, tipe: x.tipe, pertanyaan: x.pertanyaan, opsi: x.opsi, o: e.o }; }).filter(Boolean),
      jawaban
    };
  },

  siswa_jawab({ p_token, p_hasil_id, p_data }) {
    const r = sesiSiswa(p_token);
    if (!r) return gagalJ("Sesi login berakhir. Silakan login lagi.", true);
    const h = q("select * from hasil where id = ? and siswa_id = ?").get(Number(p_hasil_id), r.siswa_id);
    if (!h) return gagalJ("Data ujian tidak ditemukan.");
    if (h.status === "selesai") return { ok: false, selesai: true, pesan: "Ujian ini sudah selesai." };
    if (h.perangkat !== r.perangkat) return gagalJ("Login Anda sudah di-reset. Silakan login lagi.", true);
    if (Date.now() > h.batas + 120e3) { selesaikan(h, h.batas); return { ok: false, selesai: true, pesan: "Waktu ujian sudah habis." }; }
    if (!Array.isArray(p_data) || p_data.length > 300 || JSON.stringify(p_data).length > 500000) return gagalJ("Data jawaban tidak valid.");
    const ids = new Set(JSON.parse(h.urutan).map((e) => e.s));
    const ins = q(`insert into jawaban (hasil_id, soal_id, jawaban, ragu) values (?, ?, ?, ?)
                   on conflict (hasil_id, soal_id) do update set jawaban = excluded.jawaban, ragu = excluded.ragu`);
    tx(() => {
      for (const x of p_data) {
        const sid = Number(x?.s);
        const j = JSON.stringify(x?.j ?? null);
        if (!ids.has(sid) || j.length > 20000) continue;
        ins.run(h.id, sid, j, x.r ? 1 : 0);
      }
      q("update hasil set diperbarui = ?, ubah = ubah + 1 where id = ?").run(Date.now(), h.id);
    });
    return { ok: true, batas: iso(h.batas), sekarang: iso(Date.now()) };
  },

  siswa_selesai({ p_token, p_hasil_id }) {
    const r = sesiSiswa(p_token);
    if (!r) return gagalJ("Sesi login berakhir. Silakan login lagi.", true);
    const h = q("select * from hasil where id = ? and siswa_id = ?").get(Number(p_hasil_id), r.siswa_id);
    if (!h) return gagalJ("Data ujian tidak ditemukan.");
    if (h.status === "selesai") return { ok: true };
    if (h.perangkat !== r.perangkat) return gagalJ("Login Anda sudah di-reset. Silakan login lagi.", true);
    selesaikan(h, Math.min(Date.now(), h.batas));
    return { ok: true };
  }
};

// gambar soal: hanya untuk siswa yang sedang mengerjakan ujian itu
const IMG_RE = /data-soal="([^"]+)"/g;
const namaGambar = (p) => crypto.createHash("sha1").update(p).digest("hex") + (path.extname(p).toLowerCase().replace(/[^.a-z0-9]/g, "") || ".img");
function gambarUjian({ token: tok, hasil_id }) {
  const r = sesiSiswa(tok);
  if (!r) return { error: "Sesi login berakhir." };
  const h = q("select * from hasil where id = ? and siswa_id = ?").get(Number(hasil_id), r.siswa_id);
  const u = h && PK?.ujian.get(h.ujian_id);
  if (!u || h.status !== "mengerjakan" || h.perangkat !== r.perangkat) return { error: "Ujian tidak ditemukan." };
  const urls = {};
  for (const e of JSON.parse(h.urutan)) {
    const x = u.soalMap.get(e.s);
    const teks = JSON.stringify([x?.pertanyaan, x?.opsi]).replace(/\\"/g, '"');
    for (const m of teks.matchAll(IMG_RE)) {
      if (fs.existsSync(path.join(GAMBAR, namaGambar(m[1])))) urls[m[1]] = `/gambar/${namaGambar(m[1])}?k=${encodeURIComponent(tok)}`;
    }
  }
  return { urls };
}

// ---------------------------------------------------------------- koneksi online (akun operator)
async function online(pathUrl, { body, method = "POST", auth = true } = {}) {
  const headers = { apikey: SUPA.key, "Content-Type": "application/json" };
  if (auth) headers.Authorization = `Bearer ${await aksesToken()}`;
  let res;
  try {
    res = await fetch(SUPA.url + pathUrl, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(60000) });
  } catch (_) {
    throw new Error("Tidak ada koneksi internet / server online tidak terjangkau.");
  }
  const teks = await res.text();
  let data = null;
  try { data = teks ? JSON.parse(teks) : null; } catch (_) { data = teks; }
  if (!res.ok) {
    const pesan = data?.message || data?.msg || data?.error_description || data?.error || `HTTP ${res.status}`;
    const e = new Error(/Invalid login credentials/i.test(pesan) ? "Username/email atau password salah." : pesan);
    e.status = res.status;
    throw e;
  }
  return data;
}
async function aksesToken() {
  const a = kvGet("auth");
  if (!a) throw new Error("Belum login akun operator online.");
  if (Date.now() < a.expires_at - 60e3) return a.access_token;
  const r = await online("/auth/v1/token?grant_type=refresh_token", { body: { refresh_token: a.refresh_token }, auth: false })
    .catch((e) => { if (e.status === 400 || e.status === 401) { kvSet("auth", null); throw new Error("Login online berakhir. Login lagi dengan akun operator."); } throw e; });
  kvSet("auth", { ...a, access_token: r.access_token, refresh_token: r.refresh_token, expires_at: Date.now() + r.expires_in * 1000 });
  return r.access_token;
}
async function loginOnline(id, password) {
  const v = String(id || "").trim().toLowerCase();
  const email = v.includes("@") ? v : `${v}@${USERNAME_DOMAIN}`;
  const r = await online("/auth/v1/token?grant_type=password", { body: { email, password }, auth: false });
  const prof = await fetch(`${SUPA.url}/rest/v1/profil?select=peran,nama&id=eq.${r.user.id}`, { headers: { apikey: SUPA.key, Authorization: `Bearer ${r.access_token}` } }).then((x) => x.json());
  if (prof?.[0]?.peran !== "operator") throw new Error("Akun ini bukan operator. Server Ujian hanya bisa dihubungkan dengan akun operator.");
  kvSet("auth", { access_token: r.access_token, refresh_token: r.refresh_token, expires_at: Date.now() + r.expires_in * 1000, email, nama: prof[0].nama });
  catat(`Login online sebagai ${prof[0].nama}`);
  await ambilSekolah();
  return { nama: prof[0].nama };
}

async function unduhPaket(ids) {
  const p = await online("/rest/v1/rpc/server_ujian_paket", { body: { p_ujian_ids: ids, p_server: CFG.nama } });
  gabungPaket(p);
  // gambar soal (bucket privat "soal", dibaca dengan akun operator)
  const paths = new Set();
  for (const u of p.ujian) for (const s of u.soal) for (const m of JSON.stringify([s.pertanyaan, s.opsi]).replace(/\\"/g, '"').matchAll(IMG_RE)) paths.add(m[1]);
  let ok = 0, gagal = 0;
  for (const g of paths) {
    const file = path.join(GAMBAR, namaGambar(g));
    if (fs.existsSync(file)) { ok++; continue; }
    try {
      const res = await fetch(`${SUPA.url}/storage/v1/object/authenticated/soal/${g.split("/").map(encodeURIComponent).join("/")}`,
        { headers: { apikey: SUPA.key, Authorization: `Bearer ${await aksesToken()}` }, signal: AbortSignal.timeout(60000) });
      if (!res.ok) throw new Error(String(res.status));
      fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
      ok++;
    } catch (_) { gagal++; }
  }
  catat(`Paket diunduh: ${p.ujian.length} jadwal, gambar ${ok} OK${gagal ? `, ${gagal} gagal` : ""}`);
  return { jadwal: p.ujian.length, gambar: ok, gambar_gagal: gagal };
}

// ---------------------------------------------------------------- kirim hasil
let SYNC = { jalan: false, terakhir: null, pesan: "Belum pernah mengirim.", ok: null };
async function kirimHasil() {
  if (SYNC.jalan) return SYNC;
  if (!kvGet("auth")) { SYNC = { ...SYNC, pesan: "Belum login akun operator online.", ok: false }; return SYNC; }
  SYNC.jalan = true;
  let kirim = 0, tolak = 0;
  try {
    for (;;) {
      const rows = q("select * from hasil where ubah > terkirim order by id limit 50").all();
      if (!rows.length) break;
      const data = rows.map((h) => ({
        ujian_id: h.ujian_id, siswa_id: h.siswa_id, status: h.status, mulai: iso(h.mulai), selesai: iso(h.selesai), batas: iso(h.batas),
        urutan: JSON.parse(h.urutan),
        jawaban: q("select soal_id, jawaban, ragu from jawaban where hasil_id = ?").all(h.id).map((j) => ({ s: j.soal_id, j: JSON.parse(j.jawaban), r: Boolean(j.ragu) }))
      }));
      const r = await online("/rest/v1/rpc/server_ujian_kirim", { body: { p_data: data } });
      const alasan = new Map((r.ditolak || []).map((t) => [`${t.ujian_id}:${t.siswa_id}`, t.alasan]));
      tx(() => rows.forEach((h) => {
        const a = alasan.get(`${h.ujian_id}:${h.siswa_id}`) || null;
        q("update hasil set terkirim = ?, catatan = ? where id = ?").run(h.ubah, a, h.id);
      }));
      kirim += rows.length - alasan.size;
      tolak += alasan.size;
    }
    SYNC = { jalan: false, terakhir: Date.now(), ok: true, pesan: kirim || tolak ? `${kirim} hasil terkirim${tolak ? `, ${tolak} ditolak (lihat catatan)` : ""}.` : "Semua hasil sudah terkirim." };
    if (kirim || tolak) catat(`Kirim hasil: ${SYNC.pesan}`);
  } catch (e) {
    SYNC = { jalan: false, terakhir: Date.now(), ok: false, pesan: e.message };
  }
  return SYNC;
}
setInterval(() => { if (q("select 1 from hasil where ubah > terkirim limit 1").get()) kirimHasil(); }, SYNC_DETIK * 1000);
setInterval(() => { try { tutupKadaluarsa(); token(); } catch (e) { console.error(e); } }, 15000);
// server yang sudah login online tapi belum menyimpan logo madrasah (versi lama): ambil sekali
if (kvGet("auth") && !kvGet("sekolah")) setTimeout(() => ambilSekolah(), 3000);

// ---------------------------------------------------------------- admin
const adminSesi = new Map(); // id -> kedaluwarsa
const lokalIP = (ip) => /^(::1|127\.|::ffff:127\.)/.test(ip || "");
function bolehAdmin(req) {
  if (lokalIP(req.socket.remoteAddress)) return true;
  const c = /(?:^|;\s*)cbt_adm=([a-f0-9]{48})/.exec(req.headers.cookie || "");
  return Boolean(c && adminSesi.get(c[1]) > Date.now());
}
function alamatIP() {
  return Object.values(os.networkInterfaces()).flat().filter((n) => n && n.family === "IPv4" && !n.internal).map((n) => n.address);
}

function statusSiswa(ujianId) {
  const u = PK?.ujian.get(Number(ujianId));
  if (!u) throw new Error("Jadwal tidak ada di Server Ujian.");
  tutupKadaluarsa();
  const login = new Set(q("select siswa_id from sesi where terakhir > ?").all(Date.now() - 12 * 3600e3).map((r) => r.siswa_id));
  return [...PK.siswa.values()].filter((s) => u.kelas_ids.includes(s.kelas_id)).map((s) => {
    const p = PK.peserta.get(s.id);
    const h = q("select * from hasil where ujian_id = ? and siswa_id = ?").get(u.id, s.id);
    const terjawab = h ? q("select jawaban from jawaban where hasil_id = ?").all(h.id).filter((j) => terisi(JSON.parse(j.jawaban))).length : 0;
    return {
      siswa_id: s.id, nisn: s.nisn, nama: s.nama, kelas: kelasNama(s),
      ruang: p ? PK.ruang.get(p.ruang_id)?.kode || "" : "", sesi: p ? PK.sesi.get(p.sesi_id)?.nama || "" : "", urut: p?.urut ?? null,
      status: u.selesaiOnline.has(s.id) ? "online" : h?.status || "belum",
      mulai: iso(h?.mulai), selesai: iso(h?.selesai), batas: iso(h?.batas), diperbarui: iso(h?.diperbarui),
      terkunci: Boolean(h?.perangkat), login: login.has(s.id), terjawab, total: h ? JSON.parse(h.urutan).length : null,
      terkirim: h ? h.terkirim >= h.ubah : null, catatan: h?.catatan || null
    };
  }).sort((a, b) => (a.ruang || "~").localeCompare(b.ruang || "~") || (a.sesi || "").localeCompare(b.sesi || "") || (a.urut ?? 1e9) - (b.urut ?? 1e9) || a.nama.localeCompare(b.nama));
}

const ADMIN = {
  status(_, req) {
    const t = token();
    const auth = kvGet("auth");
    const jadwal = PK ? [...PK.ujian.values()].map((u) => {
      const c = q(`select count(*) filter (where status = 'mengerjakan') m, count(*) filter (where status = 'selesai') s,
                          count(*) filter (where ubah > terkirim) b, count(*) filter (where catatan is not null) t from hasil where ujian_id = ?`).get(u.id);
      const peserta = [...PK.siswa.values()].filter((s) => u.kelas_ids.includes(s.kelas_id)).length;
      return {
        id: u.id, tanggal: u.tanggal, jam_ke: u.jam_ke, mapel: u.mapel, jenis: u.jenis, kode: u.kode, harian: u.harian,
        kelas: u.kelas_ids.map((k) => PK.kelas.get(k)?.nama).filter(Boolean).join(", "), soal: u.soal.length, durasi: u.durasi,
        pakai_token: u.pakai_token, peserta, mengerjakan: c.m, selesai: c.s, selesai_online: u.selesaiOnline.size, belum_terkirim: c.b, ditolak: c.t
      };
    }) : [];
    return {
      server: { nama: CFG.nama, port: CFG.port, ip: alamatIP(), versi: VERSI },
      sekarang: iso(Date.now()), hari: hariWIB(),
      token: { kode: t.kode, berikut: iso(t.berikut), menit: TOKEN_MENIT, lama: t.lama && Date.now() < t.lama_sampai ? t.lama : null },
      online: { login: auth ? { nama: auth.nama, email: auth.email } : null, kirim: { ...SYNC, terakhir: iso(SYNC.terakhir) } },
      paket: { diunduh: PK?.raw.diunduh || null, sekolah: PK?.raw.sekolah?.nama || null, jadwal, siswa: PK?.siswa.size || 0 },
      sekolah: sekolahInfo(),
      belum_terkirim: q("select count(*) n from hasil where ubah > terkirim").get().n,
      pin: Boolean(kvGet("pin")),
      lokal: lokalIP(req?.socket.remoteAddress)
    };
  },
  async login_online({ id, password }) { return loginOnline(id, password); },
  logout_online() { kvSet("auth", null); catat("Logout akun online"); return { ok: true }; },
  async jadwal_online({ dari, sampai }) { return online("/rest/v1/rpc/server_ujian_jadwal", { body: { p_dari: dari, p_sampai: sampai } }); },
  async unduh({ ids }) {
    if (!Array.isArray(ids) || !ids.length) throw new Error("Pilih minimal satu jadwal.");
    return unduhPaket(ids.map(Number));
  },
  async hapus_jadwal({ id, lepas }) {
    id = Number(id);
    if (!PK?.ujian.get(id)) throw new Error("Jadwal tidak ada di Server Ujian.");
    if (q("select 1 from hasil where ujian_id = ? and status = 'mengerjakan'").get(id)) throw new Error("Masih ada siswa yang sedang mengerjakan jadwal ini.");
    if (q("select 1 from hasil where ujian_id = ? and ubah > terkirim").get(id)) throw new Error("Masih ada hasil yang belum terkirim ke online. Kirim hasil dulu.");
    if (lepas) await online("/rest/v1/rpc/server_ujian_lepas", { body: { p_ujian_ids: [id] } });
    const p = kvGet("paket");
    p.ujian = p.ujian.filter((u) => u.id !== id);
    tx(() => {
      q("delete from jawaban where hasil_id in (select id from hasil where ujian_id = ?)").run(id);
      q("delete from hasil where ujian_id = ?").run(id);
    });
    kvSet("paket", p.ujian.length ? p : null);
    muatPaket();
    catat(`Jadwal ${id} dihapus dari Server Ujian${lepas ? " dan dikembalikan ke online" : ""}`);
    return { ok: true };
  },
  ganti_token() { const t = gantiToken(); catat("Token diganti manual"); return { kode: t.kode }; },
  status_siswa({ ujian_id }) { return statusSiswa(ujian_id); },
  reset_login({ ujian_id, siswa_id }) {
    tx(() => {
      q("update hasil set perangkat = null where ujian_id = ? and siswa_id = ? and status = 'mengerjakan'").run(Number(ujian_id), Number(siswa_id));
      q("delete from sesi where siswa_id = ?").run(Number(siswa_id));
    });
    return { ok: true };
  },
  paksa_selesai({ ujian_id, siswa_id }) {
    const h = q("select * from hasil where ujian_id = ? and siswa_id = ? and status = 'mengerjakan'").get(Number(ujian_id), Number(siswa_id));
    if (h) selesaikan(h, Date.now());
    return { ok: true };
  },
  async kirim() { return kirimHasil(); },
  atur({ nama, pin }) {
    if (nama !== undefined) {
      const n = String(nama).trim().slice(0, 60);
      if (!n) throw new Error("Nama Server Ujian wajib diisi.");
      CFG.nama = n;
    }
    if (pin !== undefined) {
      const p = String(pin).trim();
      if (p && !/^\d{4,8}$/.test(p)) throw new Error("PIN pengawas harus 4–8 angka.");
      kvSet("pin", p ? hashTok("pin:" + p) : null);
      if (!p) adminSesi.clear();
    }
    kvSet("config", { nama: CFG.nama, port: CFG.port });
    return { ok: true };
  },
  log() { return q("select waktu, pesan from log order by waktu desc limit 100").all().map((r) => ({ waktu: iso(r.waktu), pesan: r.pesan })); }
};

// ---------------------------------------------------------------- HTTP
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml", ".ico": "image/x-icon" };
const kirimJson = (res, code, obj, extra = {}) => { res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...extra }); res.end(JSON.stringify(obj)); };
function kirimFile(res, file, ganti) {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404, { "Content-Type": "text/plain" }); return res.end("Tidak ditemukan"); }
  const ext = path.extname(file).toLowerCase();
  let isi = fs.readFileSync(file);
  if (ganti) isi = ganti(isi.toString("utf8"));
  res.writeHead(200, { "Content-Type": MIME[ext] || "application/octet-stream", "Cache-Control": ext === ".html" ? "no-store" : "public, max-age=300" });
  res.end(isi);
}
// halaman ujian online dipakai apa adanya: koneksi Supabase diganti klien lokal, font internet dibuang
const lokalkan = (html) => html
  .replace(/<link[^>]+fonts\.(googleapis|gstatic)\.com[^>]*>\s*/g, "")
  .replace(/<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase[^"]*"><\/script>\s*/g, "")
  .replace(/<script src="\/supabase-config\.js"><\/script>\s*/g, "")
  .replace(/<script src="\/supabase-client\.js"><\/script>/g, '<script src="/klien.js"></script>');

function bacaBody(req, max = 1_000_000) {
  return new Promise((resolve, reject) => {
    let n = 0; const parts = [];
    req.on("data", (c) => { n += c.length; if (n > max) { reject(new Error("Data terlalu besar.")); req.destroy(); } else parts.push(c); });
    req.on("end", () => { try { const t = Buffer.concat(parts).toString("utf8"); resolve(t ? JSON.parse(t) : {}); } catch (_) { reject(new Error("Data tidak valid.")); } });
    req.on("error", reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const p = decodeURIComponent(url.pathname);
  try {
    if (req.method === "POST" && p.startsWith("/rpc/")) {
      const fn = RPC[p.slice(5)];
      if (!fn) return kirimJson(res, 404, { message: "Fungsi tidak ada." });
      return kirimJson(res, 200, fn(await bacaBody(req)));
    }
    if (req.method === "POST" && p === "/fn/gambar-ujian") return kirimJson(res, 200, gambarUjian(await bacaBody(req)));
    if (p.startsWith("/gambar/")) {
      const nama = p.slice(8);
      if (!/^[a-f0-9]{40}\.[a-z0-9]{1,5}$/.test(nama) || !sesiSiswa(url.searchParams.get("k"))) { res.writeHead(403); return res.end(); }
      return kirimFile(res, path.join(GAMBAR, nama));
    }
    if (p === "/admin/api/masuk" && req.method === "POST") {
      const { pin } = await bacaBody(req);
      const h = kvGet("pin");
      if (!h || hashTok("pin:" + String(pin || "").trim()) !== h) return kirimJson(res, 403, { message: h ? "PIN salah." : "PIN pengawas belum diatur di laptop server." });
      const id = crypto.randomBytes(24).toString("hex");
      adminSesi.set(id, Date.now() + 12 * 3600e3);
      return kirimJson(res, 200, { ok: true }, { "Set-Cookie": `cbt_adm=${id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200` });
    }
    if (p.startsWith("/admin/api/")) {
      if (!bolehAdmin(req)) return kirimJson(res, 401, { message: "Masukkan PIN pengawas." });
      const nama = p.slice(11);
      const lokalSaja = ["login_online", "logout_online", "unduh", "hapus_jadwal", "atur", "jadwal_online"];
      if (lokalSaja.includes(nama) && !lokalIP(req.socket.remoteAddress)) return kirimJson(res, 403, { message: "Hanya bisa dari laptop Server Ujian." });
      const fn = ADMIN[nama];
      if (!fn || req.method !== "POST") return kirimJson(res, 404, { message: "Tidak ada." });
      try {
        return kirimJson(res, 200, await fn(await bacaBody(req), req));
      } catch (e) {
        return kirimJson(res, 400, { message: e.message });
      }
    }
    if (p === "/admin" || p === "/admin/") return kirimFile(res, path.join(APP, "admin.html"));
    if (p === "/" || p === "/index.html") return kirimFile(res, path.join(APP, "login.html"));
    if (p === "/klien.js") return kirimFile(res, path.join(APP, "klien.js"));
    if (p === "/ujian-siswa.html") return kirimFile(res, path.join(WEB, "ujian-siswa.html"), lokalkan);
    if (p.startsWith("/assets/") && !p.includes("..")) return kirimFile(res, path.join(WEB, p));
    if (p === "/favicon.ico" || p === "/logo") return kirimLogo(res);
    if (p === "/info") return kirimJson(res, 200, { sekolah: sekolahInfo(), server: CFG.nama });
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Tidak ditemukan");
  } catch (e) {
    console.error(e);
    if (!res.headersSent) kirimJson(res, 500, { message: "Kesalahan Server Ujian: " + e.message });
  }
});

server.on("error", (e) => {
  if (e.code === "EADDRINUSE") console.error(`\nPort ${CFG.port} sudah dipakai program lain (atau Server Ujian sudah berjalan di jendela lain).\n`);
  else console.error(e);
  process.exit(1);
});
server.listen(CFG.port, process.env.CBT_HOST || "0.0.0.0", () => {
  token();
  const ip = alamatIP();
  console.log("==============================================");
  console.log(` A-CBT Server Ujian ${VERSI} — ${CFG.nama}`);
  console.log("==============================================");
  console.log(` Admin (di laptop ini) : http://localhost:${CFG.port}/admin`);
  ip.forEach((a) => console.log(` Siswa membuka         : http://${a}:${CFG.port}`));
  console.log(" Jangan tutup jendela ini selama ujian berlangsung.\n");
  if (process.env.CBT_BUKA === "1" && process.platform === "win32") spawn("cmd", ["/c", "start", "", `http://localhost:${CFG.port}/admin`], { detached: true, stdio: "ignore" }).unref();
});
