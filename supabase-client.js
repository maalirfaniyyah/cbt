// Klien Supabase bersama + helper sesi login A-CBT.
// Urutan script di halaman:
//   1. https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2
//   2. /supabase-config.js
//   3. /supabase-client.js   (file ini)
(() => {
  const REMEMBER_KEY = "cbt_remember";
  const IDENTITY_KEY = "cbt_identity";

  const remembered = () => localStorage.getItem(REMEMBER_KEY) === "1";
  const activeStore = () => (remembered() ? localStorage : sessionStorage);

  // Sesi Supabase disimpan di localStorage bila "Ingat sesi" dicentang,
  // selain itu di sessionStorage (hilang saat browser/tab ditutup).
  const authStorage = {
    getItem: (k) => localStorage.getItem(k) ?? sessionStorage.getItem(k),
    setItem: (k, v) => activeStore().setItem(k, v),
    removeItem: (k) => {
      localStorage.removeItem(k);
      sessionStorage.removeItem(k);
    }
  };

  const cfg = window.CBT_SUPABASE;
  if (!window.supabase || !cfg) {
    console.error("Supabase belum dimuat: cek urutan script.");
    return;
  }

  const db = window.supabase.createClient(cfg.url, cfg.publishableKey, {
    auth: { storage: authStorage, persistSession: true, autoRefreshToken: true }
  });

  function readIdentity() {
    const raw = localStorage.getItem(IDENTITY_KEY) ?? sessionStorage.getItem(IDENTITY_KEY);
    try {
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function saveIdentity(identity) {
    localStorage.removeItem(IDENTITY_KEY);
    sessionStorage.removeItem(IDENTITY_KEY);
    activeStore().setItem(IDENTITY_KEY, JSON.stringify(identity));
  }

  function clearIdentity() {
    localStorage.removeItem(IDENTITY_KEY);
    sessionStorage.removeItem(IDENTITY_KEY);
  }

  // Guru boleh login dengan username (NUPTK/NIP). Disimpan di Supabase Auth
  // sebagai email internal — harus sama dengan Edge Function kelola-akun-guru.
  const USERNAME_DOMAIN = "guru.acbt.local";
  const toLoginEmail = (id) => {
    const v = String(id).trim().toLowerCase();
    return v.includes("@") ? v : `${v}@${USERNAME_DOMAIN}`;
  };

  // Login operator/guru: cek password di Supabase Auth, lalu cek peran di tabel profil.
  async function login(identifier, password, expectedRole, remember) {
    localStorage.setItem(REMEMBER_KEY, remember ? "1" : "0");

    const { data, error } = await db.auth.signInWithPassword({ email: toLoginEmail(identifier), password });
    if (error) {
      const who = expectedRole === "guru" ? "NUPTK/NIP/email" : "Email";
      const msg = /invalid login credentials/i.test(error.message)
        ? `${who} atau password salah.`
        : /banned/i.test(error.message)
          ? "Akun ini sedang dinonaktifkan. Hubungi operator."
          : `Gagal login: ${error.message}`;
      return { ok: false, message: msg };
    }

    const { data: profil, error: profilError } = await db
      .from("profil")
      .select("peran, nama")
      .eq("id", data.user.id)
      .maybeSingle();

    if (profilError || !profil) {
      await db.auth.signOut();
      return { ok: false, message: "Akun belum terdaftar sebagai operator atau guru. Hubungi operator." };
    }

    if (profil.peran !== expectedRole) {
      await db.auth.signOut();
      const label = profil.peran === "operator" ? "Operator" : "Guru";
      return { ok: false, message: `Akun ini terdaftar sebagai ${label}. Pilih tab ${label} untuk masuk.` };
    }

    const email = data.user.email || "";
    const identity = {
      role: profil.peran,
      nama: profil.nama,
      email: email.endsWith(`@${USERNAME_DOMAIN}`) ? email.split("@")[0] : email
    };
    saveIdentity(identity);
    return { ok: true, identity };
  }

  async function logout() {
    try {
      await db.auth.signOut();
    } finally {
      clearIdentity();
    }
  }

  // Untuk halaman di balik login: pastikan sesi Supabase masih berlaku.
  async function verifySession() {
    const { data } = await db.auth.getSession();
    if (!data.session) {
      clearIdentity();
      return false;
    }
    return true;
  }

  window.CBT_AUTH = { db, login, logout, verifySession, readIdentity, clearIdentity };
})();
