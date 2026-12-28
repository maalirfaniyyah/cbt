// =====================================================================
// A-CBT — Edge Function: gambar-ujian
// Memberi link sementara (signed URL, 4 jam) untuk gambar soal kepada SISWA
// yang sedang mengerjakan ujian. Siswa tidak punya akun Supabase, jadi
// pemeriksaan memakai token sesi login siswa (tabel siswa_sesi, migrasi 015).
//
// POST JSON: { token, hasil_id }
// Balas     : { urls: { "<path>": "<signed url>", ... } }
//
// Hanya gambar yang benar-benar dipakai di soal ujian itu yang diberi link.
// Deploy: Dashboard → Edge Functions → Via Editor, nama "gambar-ujian",
// Verify JWT = OFF (pemeriksaan dilakukan sendiri di bawah).
// =====================================================================
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS"
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" }
  });
}

function serviceKey(): string {
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (legacy) return legacy;
  const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
  return keys.default ?? Object.values(keys)[0] ?? "";
}

async function sha256hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const IMG_RE = /data-soal="([^"]+)"/g;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Metode tidak didukung." }, 405);

  let body: { token?: string; hasil_id?: number };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Data tidak valid." }, 400);
  }
  const token = String(body.token ?? "");
  const hasilId = Number(body.hasil_id);
  if (token.length < 32 || !Number.isInteger(hasilId)) return json({ error: "Data tidak valid." }, 400);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, serviceKey(), {
    auth: { persistSession: false, autoRefreshToken: false }
  });

  // 1. sesi login siswa masih berlaku
  const { data: sesi } = await admin
    .from("siswa_sesi")
    .select("siswa_id, perangkat, terakhir")
    .eq("token_hash", await sha256hex(token))
    .maybeSingle();
  if (!sesi || Date.now() - new Date(sesi.terakhir).getTime() > 12 * 3600 * 1000) {
    return json({ error: "Sesi login berakhir." }, 401);
  }

  // 2. ujian milik siswa itu, sedang dikerjakan di perangkat ini
  const { data: hasil } = await admin
    .from("hasil_ujian")
    .select("siswa_id, status, perangkat, urutan")
    .eq("id", hasilId)
    .maybeSingle();
  if (!hasil || hasil.siswa_id !== sesi.siswa_id || hasil.status !== "mengerjakan" || hasil.perangkat !== sesi.perangkat) {
    return json({ error: "Ujian tidak ditemukan." }, 403);
  }

  // 3. kumpulkan path gambar dari soal-soal ujian itu
  const ids = (hasil.urutan ?? []).map((u: { s: number }) => u.s).filter(Number.isInteger);
  if (!ids.length) return json({ urls: {} });
  const { data: soal, error } = await admin.from("soal").select("pertanyaan, opsi").in("id", ids);
  if (error) return json({ error: "Gagal membaca soal." }, 500);
  const paths = new Set<string>();
  for (const s of soal ?? []) {
    const teks = `${s.pertanyaan ?? ""} ${JSON.stringify(s.opsi ?? "")}`.replace(/\\"/g, '"');
    for (const m of teks.matchAll(IMG_RE)) paths.add(m[1]);
  }
  if (!paths.size) return json({ urls: {} });

  const { data: signed, error: e2 } = await admin.storage.from("soal").createSignedUrls([...paths], 4 * 3600);
  if (e2) return json({ error: "Gagal membuat link gambar." }, 500);
  const urls: Record<string, string> = {};
  for (const s of signed ?? []) if (s.path && s.signedUrl) urls[s.path] = s.signedUrl;
  return json({ urls });
});
