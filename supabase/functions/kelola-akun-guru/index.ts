// =====================================================================
// A-CBT — Edge Function: kelola-akun-guru
// Membuat / mereset password / menghapus akun login guru.
// Hanya bisa dipanggil oleh akun berperan OPERATOR.
// Kunci rahasia (service role) hanya ada di server Supabase, tidak di website.
//
// Login guru: email asli, ATAU username (NUPTK/NIP) yang disimpan sebagai
// email internal "<username>@guru.acbt.local" (tidak pernah dikirimi email).
//
// Aksi (POST JSON):
//   { action: "list" }
//   { action: "create", guru_id, username | email, password }
//   { action: "reset_password", user_id, password }
//   { action: "set_aktif", user_ids: [...], aktif: true | false }   (nonaktif = blokir login)
//   { action: "delete", user_id }
//   { action: "list_sandi" }   → { sandi: { <user_id>: { password, diganti_guru } } }
//
// Salinan password (migration 021, tabel akun_sandi): password yang dibuat
// operator (create / reset_password) disimpan TERENKRIPSI AES-GCM agar bisa
// diunduh operator. Kunci diturunkan dari kunci rahasia server (tidak pernah
// keluar dari Edge Function). Password yang diganti guru sendiri tidak disimpan.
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
  // Proyek dengan kunci API baru: SUPABASE_SECRET_KEYS = {"default":"sb_secret_..."}
  const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
  return keys.default ?? Object.values(keys)[0] ?? "";
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_RE = /^[A-Za-z0-9._-]{3,40}$/;
const USERNAME_DOMAIN = "guru.acbt.local";

const usernameOf = (email?: string | null) =>
  email && email.endsWith(`@${USERNAME_DOMAIN}`) ? email.slice(0, -(USERNAME_DOMAIN.length + 1)) : null;

const isBanned = (until?: string | null) => Boolean(until && new Date(until).getTime() > Date.now());

// ---- enkripsi salinan password (AES-GCM 256, kunci = SHA-256 dari kunci rahasia server)
let kunciSandi: Promise<CryptoKey> | null = null;
function kunci(): Promise<CryptoKey> {
  kunciSandi ||= crypto.subtle
    .digest("SHA-256", new TextEncoder().encode(`acbt-sandi-v1|${serviceKey()}`))
    .then((raw) => crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]));
  return kunciSandi;
}
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function enkripsi(teks: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await kunci(), new TextEncoder().encode(teks)));
  const gabung = new Uint8Array(iv.length + ct.length);
  gabung.set(iv);
  gabung.set(ct, iv.length);
  return `v1:${b64(gabung)}`;
}
async function dekripsi(sandi: string): Promise<string | null> {
  try {
    if (!sandi.startsWith("v1:")) return null;
    const raw = unb64(sandi.slice(3));
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: raw.slice(0, 12) }, await kunci(), raw.slice(12));
    return new TextDecoder().decode(pt);
  } catch {
    return null; // mis. kunci rahasia server diganti → perlu reset password
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Metode tidak didukung." }, 405);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, serviceKey(), {
    auth: { persistSession: false, autoRefreshToken: false }
  });

  // 1. Pastikan pemanggil login dan berperan operator.
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: caller, error: callerErr } = await admin.auth.getUser(token);
  if (callerErr || !caller?.user) {
    return json({ error: "Sesi tidak valid. Silakan login ulang." }, 401);
  }
  const { data: me } = await admin.from("profil").select("peran").eq("id", caller.user.id).maybeSingle();
  if (me?.peran !== "operator") {
    return json({ error: "Hanya operator yang boleh mengelola akun guru." }, 403);
  }

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Data permintaan tidak valid." }, 400);
  }

  // Akun yang boleh diubah lewat fungsi ini hanya akun GURU (bukan operator).
  async function guruProfile(userId: unknown) {
    if (typeof userId !== "string") return null;
    const { data } = await admin.from("profil").select("id, peran, nama").eq("id", userId).maybeSingle();
    return data?.peran === "guru" ? data : null;
  }

  function checkPassword(pw: unknown): string | null {
    if (typeof pw !== "string" || pw.length < 6) return "Password minimal 6 karakter.";
    return null;
  }

  // simpan salinan terenkripsi; gagal menyimpan tidak membatalkan akun (hanya dilaporkan)
  async function simpanSandi(userId: string, password: string): Promise<boolean> {
    try {
      const { error } = await admin.from("akun_sandi").upsert({
        user_id: userId, sandi: await enkripsi(password), diganti_guru: false, diubah: new Date().toISOString()
      });
      return !error;
    } catch {
      return false;
    }
  }

  switch (body.action) {
    // ---------------------------------------------------------------
    case "list": {
      const { data: profils, error } = await admin
        .from("profil")
        .select("id, nama, guru_id")
        .eq("peran", "guru");
      if (error) return json({ error: error.message }, 500);

      const { data: users, error: usersErr } = await admin.auth.admin.listUsers({ perPage: 1000 });
      if (usersErr) return json({ error: usersErr.message }, 500);
      const byId = new Map(users.users.map((u) => [u.id, u]));

      return json({
        akun: (profils ?? []).map((p) => ({
          user_id: p.id,
          guru_id: p.guru_id,
          nama: p.nama,
          email: byId.get(p.id)?.email ?? null,
          username: usernameOf(byId.get(p.id)?.email),
          login_terakhir: byId.get(p.id)?.last_sign_in_at ?? null,
          aktif: !isBanned(byId.get(p.id)?.banned_until)
        }))
      });
    }

    // ---------------------------------------------------------------
    case "create": {
      const guruId = Number(body.guru_id);
      const username = String(body.username ?? "").trim().toLowerCase();
      const email = username ? `${username}@${USERNAME_DOMAIN}` : String(body.email ?? "").trim().toLowerCase();
      const pwErr = checkPassword(body.password);
      if (!Number.isInteger(guruId)) return json({ error: "Guru belum dipilih." }, 400);
      if (username && !USERNAME_RE.test(username)) {
        return json({ error: "Username hanya boleh huruf/angka, 3–40 karakter." }, 400);
      }
      if (!username && !EMAIL_RE.test(email)) return json({ error: "Format email tidak valid." }, 400);
      if (pwErr) return json({ error: pwErr }, 400);

      const { data: guru } = await admin.from("guru").select("id, nama").eq("id", guruId).maybeSingle();
      if (!guru) return json({ error: "Data guru tidak ditemukan." }, 404);

      const { data: existing } = await admin.from("profil").select("id").eq("guru_id", guruId).maybeSingle();
      if (existing) return json({ error: `${guru.nama} sudah punya akun login.` }, 409);

      const { data: created, error: createErr } = await admin.auth.admin.createUser({
        email,
        password: body.password as string,
        email_confirm: true,
        user_metadata: { nama: guru.nama }
      });
      if (createErr || !created?.user) {
        const msg = /already|registered|exists/i.test(createErr?.message ?? "")
          ? username
            ? `Username ${username} sudah dipakai akun lain.`
            : "Email ini sudah dipakai akun lain."
          : `Gagal membuat akun: ${createErr?.message}`;
        return json({ error: msg }, 400);
      }

      const { error: profilErr } = await admin
        .from("profil")
        .insert({ id: created.user.id, peran: "guru", nama: guru.nama, guru_id: guru.id });
      if (profilErr) {
        await admin.auth.admin.deleteUser(created.user.id); // batalkan agar tidak ada akun yatim
        return json({ error: `Gagal menyimpan profil: ${profilErr.message}` }, 500);
      }
      const sandi_tersimpan = await simpanSandi(created.user.id, body.password as string);
      return json({ ok: true, user_id: created.user.id, sandi_tersimpan });
    }

    // ---------------------------------------------------------------
    case "reset_password": {
      const pwErr = checkPassword(body.password);
      if (pwErr) return json({ error: pwErr }, 400);
      const target = await guruProfile(body.user_id);
      if (!target) return json({ error: "Akun guru tidak ditemukan." }, 404);

      const { error } = await admin.auth.admin.updateUserById(target.id, { password: body.password as string });
      if (error) return json({ error: `Gagal mengganti password: ${error.message}` }, 500);
      const sandi_tersimpan = await simpanSandi(target.id, body.password as string);
      return json({ ok: true, sandi_tersimpan });
    }

    // ---------------------------------------------------------------
    // Salinan password akun guru (untuk unduhan operator).
    case "list_sandi": {
      const { data: guruIds, error: gErr } = await admin.from("profil").select("id").eq("peran", "guru");
      if (gErr) return json({ error: gErr.message }, 500);
      const ids = (guruIds ?? []).map((p) => p.id);
      const { data, error } = ids.length
        ? await admin.from("akun_sandi").select("user_id, sandi, diganti_guru").in("user_id", ids)
        : { data: [], error: null };
      if (error) {
        return json({ error: /akun_sandi/.test(error.message) ? "Tabel akun_sandi belum ada. Jalankan SQL 021 dulu." : error.message }, 500);
      }
      const sandi: Record<string, { password: string | null; diganti_guru: boolean; rusak?: boolean }> = {};
      for (const r of data ?? []) {
        const password = r.sandi ? await dekripsi(r.sandi) : null;
        sandi[r.user_id] = { password, diganti_guru: r.diganti_guru, ...(r.sandi && !password ? { rusak: true } : {}) };
      }
      return json({ sandi });
    }

    // ---------------------------------------------------------------
    // Nonaktif = diblokir: akun & password tetap ada, tapi tidak bisa login.
    case "set_aktif": {
      const ids = Array.isArray(body.user_ids) ? body.user_ids : [body.user_id];
      const aktif = body.aktif === true;
      const { data: guruIds } = await admin.from("profil").select("id").eq("peran", "guru").in("id", ids.filter((x) => typeof x === "string"));
      const allowed = (guruIds ?? []).map((p) => p.id);
      if (!allowed.length) return json({ error: "Akun guru tidak ditemukan." }, 404);
      const gagal: string[] = [];
      for (const id of allowed) {
        const { error } = await admin.auth.admin.updateUserById(id, { ban_duration: aktif ? "none" : "876000h" });
        if (error) gagal.push(id);
      }
      return json({ ok: gagal.length === 0, diubah: allowed.length - gagal.length, gagal });
    }

    // ---------------------------------------------------------------
    case "delete": {
      const target = await guruProfile(body.user_id);
      if (!target) return json({ error: "Akun guru tidak ditemukan." }, 404);

      // Profil ikut terhapus (on delete cascade). Data guru & bank soalnya tetap ada.
      const { error } = await admin.auth.admin.deleteUser(target.id);
      if (error) return json({ error: `Gagal menghapus akun: ${error.message}` }, 500);
      return json({ ok: true });
    }

    default:
      return json({ error: "Aksi tidak dikenal." }, 400);
  }
});
