(() => {
  const MENU_ROUTES = {
    "Dashboard": "/dashboard.html",
    "Beranda": "/dashboard.html",
    "Profile": "/profile.html",
    "Pengumuman": "/pengumuman.html",
    "Siswa Kelas Saya": "/wali-siswa.html",
    "Jadwal Ujian": "/jadwal.html",
    "Hasil Ujian": "/hasilujian.html",
    "Setting Rapor": "/settingrapor.html",
    "Profile Sekolah": "/profilesekolah.html",

    "Data Umum / Tahun Pelajaran": "/tahunpelajaran.html",
    "Data Umum / Mata Pelajaran": "/matapelajaran.html",
    "Data Umum / Jurusan": "/jurusan.html",
    "Data Umum / Siswa": "/siswa.html",
    "Data Umum / Kelas / Rombel": "/kelas.html",
    "Data Umum / Ekstrakurikuler": "/ekstrakurikuler.html",
    "Data Umum / Guru": "/guru.html",

    "Data Ujian / Jenis Ujian": "/jenisuji.html",
    "Data Ujian / Sesi": "/sesi.html",
    "Data Ujian / Ruang": "/ruang.html",
    "Data Ujian / Atur Ruang/Sesi": "/atur-ruang-sesi.html",
    "Data Ujian / Nomor Peserta": "/nomor-peserta.html",
    "Data Ujian / Bank Soal": "/banksoal.html",
    "Data Ujian / Jadwal": "/jadwal.html",
    "Data Ujian / Alokasi Waktu": "/alokasi-waktu.html",
    "Data Ujian / Pengawas": "/pengawas.html",
    "Data Ujian / Token": "/token.html",

    "Pelaksanaan Ujian / Cetak": "/cetak.html",
    "Pelaksanaan Ujian / Status Siswa": "/statussiswa.html",
    "Pelaksanaan Ujian / Hasil Ujian": "/hasilujian.html",
    "Pelaksanaan Ujian / Analisis Soal": "/analisis-soal.html",
    "Pelaksanaan Ujian / Rekap Nilai": "/rekap-nilai.html",

    "Ulangan / Ujian / Bank Soal": "/banksoal.html",
    "Ulangan / Ujian / Jadwal": "/jadwal.html",
    "Ulangan / Ujian / Token": "/token.html",
    "Ulangan / Ujian / Cetak": "/cetak.html",
    "Ulangan / Ujian / Status Siswa": "/statussiswa.html",
    "Ulangan / Ujian / Hasil Ujian": "/hasilujian.html",
    "Ulangan / Ujian / Analisis Soal": "/analisis-soal.html",
    "Ulangan / Ujian / Rekap Nilai": "/rekap-nilai.html",

    "User Management / Administrator": "/user-admin.html",
    "User Management / Guru": "/user-guru.html",
    "User Management / Siswa": "/user-siswa.html",

    "Database / Backup": "/db-backup.html",
    "Database / Data Manager": "/db-manager.html"
  };

  function normalizeRootPath(pathname) {
    let clean = (pathname || "/dashboard.html").replace(/\/+$/, "");
    if (!clean) clean = "/dashboard.html";
    if (!clean.startsWith("/")) clean = `/${clean}`;
    return clean.toLowerCase();
  }

  const NORMALIZED_ROUTES = Object.fromEntries(
    Object.entries(MENU_ROUTES).map(([title, route]) => [title, normalizeRootPath(route)])
  );

  const OPERATOR_TREE = [
    { section: "HOME" },
    { icon: "🖥️", title: "Dashboard" },
    {
      icon: "🗄️",
      title: "Data Umum",
      children: [
        "Tahun Pelajaran", "Mata Pelajaran", "Jurusan", "Siswa",
        "Kelas / Rombel", "Ekstrakurikuler", "Guru"
      ]
    },
    {
      icon: "🎓",
      title: "Data Ujian",
      children: [
        "Jenis Ujian", "Sesi", "Ruang", "Atur Ruang/Sesi", "Nomor Peserta",
        "Bank Soal", "Jadwal", "Alokasi Waktu", "Pengawas", "Token"
      ]
    },
    { icon: "📢", title: "Pengumuman" },
    { section: "PELAKSANAAN" },
    {
      icon: "📝",
      title: "Pelaksanaan Ujian",
      children: ["Cetak", "Status Siswa", "Hasil Ujian", "Analisis Soal", "Rekap Nilai"]
    },
    { section: "RAPOR" },
    { icon: "📄", title: "Setting Rapor" },
    { section: "PENGATURAN" },
    { icon: "🏫", title: "Profile Sekolah" },
    { icon: "👥", title: "User Management", children: ["Administrator", "Guru", "Siswa"] },
    { icon: "💾", title: "Database", children: ["Backup", "Data Manager"] }
  ];

  const GURU_TREE = [
    { section: "HOME" },
    { icon: "🖥️", title: "Beranda" },
    { icon: "👤", title: "Profile" },
    { icon: "📢", title: "Pengumuman" },
    { icon: "🧑‍🎓", title: "Siswa Kelas Saya", wali: true }, // hanya tampil untuk wali kelas
    {
      icon: "🎓",
      title: "Ulangan / Ujian",
      open: true,
      children: [
        "Bank Soal", "Jadwal", "Token", "Cetak", "Status Siswa",
        "Hasil Ujian", "Analisis Soal", "Rekap Nilai"
      ]
    },
    { section: "RAPOR" },
    { icon: "📄", title: "Setting Rapor" }
  ];

  const SISWA_TREE = [
    { section: "HOME" },
    { icon: "🖥️", title: "Beranda" },
    { icon: "📝", title: "Jadwal Ujian" },
    { icon: "📊", title: "Hasil Ujian" },
    { icon: "👤", title: "Profile" }
  ];

  const ROLE_CONFIG = {
    operator: { label: "Operator", sub: "Akses Penuh Semua Menu", tree: OPERATOR_TREE },
    guru: { label: "Guru", sub: "Panel Pengajar & Soal", tree: GURU_TREE },
    siswa: { label: "Siswa", sub: "Panel Peserta Ujian", tree: SISWA_TREE }
  };

  const SIDEBAR_STORAGE_KEY = "cbt_sidebar_collapsed";
  const THEME_STORAGE_KEY = "cbt_theme";

  // 0. Shell: halaman yang hanya berisi <main class="content"> dibungkus otomatis
  //    dengan sidebar + topbar yang sama seperti dashboard.html.
  function ensureShell() {
    if (document.getElementById("sidebar")) return;
    const main = document.querySelector("main.content") || document.createElement("main");
    main.classList.add("content");

    const sidebar = document.createElement("aside");
    sidebar.className = "sidebar";
    sidebar.id = "sidebar";
    sidebar.innerHTML = `
      <div class="sidebar-inner">
        <div class="sidebar-head">
          <div class="brand-badge" title="CBT MA Al-Irfaniyyah">A-CBT</div>
          <div class="brand-text">
            <h1>MA Al-Irfaniyyah</h1>
            <span id="periodeLabel">Memuat periode...</span>
          </div>
        </div>
        <div class="role-pill-wrap"><span class="role-pill" id="sidebarRoleBadge"></span></div>
        <nav class="nav-wrap" aria-label="Navigasi"><ul class="nav-list" id="navList"></ul></nav>
        <div class="sidebar-foot">
          <div class="user-box">
            <strong id="userDisplay"></strong>
            <small id="roleSubtext"></small>
          </div>
          <button type="button" class="logout-btn" id="logoutBtn" title="Logout">LOGOUT</button>
        </div>
      </div>`;

    const wrap = document.createElement("div");
    wrap.className = "main-wrap";
    wrap.innerHTML = `
      <header class="topbar">
        <div class="topbar-left">
          <button type="button" class="menu-btn" id="menuBtn"
            aria-label="Tampilkan atau sembunyikan menu" aria-expanded="true">☰</button>
          <h1 class="page-title" id="pageTitle">${document.body.dataset.pageTitle || ""}</h1>
        </div>
        <div class="topbar-actions">
          <button type="button" class="theme-btn" id="themeToggle" aria-label="Ganti tema">
            <span id="themeIcon">🌙</span>
            <span class="theme-text" id="themeText">Mode Gelap</span>
          </button>
        </div>
      </header>`;
    wrap.appendChild(main);
    document.body.prepend(sidebar, wrap);
  }
  ensureShell();

  // 1. Theme
  const themeToggle = document.getElementById("themeToggle");
  const themeIcon = document.getElementById("themeIcon");
  const themeText = document.getElementById("themeText");
  const themeColorMeta = document.getElementById("themeColorMeta");

  function applyTheme(isDark) {
    document.body.classList.toggle("dark", isDark);
    if (themeIcon) themeIcon.textContent = isDark ? "☀️" : "🌙";
    if (themeText) themeText.textContent = isDark ? "Mode Terang" : "Mode Gelap";
    if (themeColorMeta) themeColorMeta.setAttribute("content", isDark ? "#0b1215" : "#0f766e");
    localStorage.setItem(THEME_STORAGE_KEY, isDark ? "dark" : "light");
  }

  applyTheme(localStorage.getItem(THEME_STORAGE_KEY) === "dark");
  themeToggle?.addEventListener("click", () => {
    applyTheme(!document.body.classList.contains("dark"));
  });

  // 2. Role & user info — dari akun yang login (supabase-client.js), bukan dari URL.
  //    Belum login? Kembali ke halaman login.
  const auth = window.CBT_AUTH;
  const identity = auth?.readIdentity();
  if (!identity || !ROLE_CONFIG[identity.role]) {
    window.location.replace("/index.html");
    return;
  }
  // Cek di latar belakang bahwa sesi Supabase masih berlaku (mis. sudah kedaluwarsa).
  auth.verifySession().then((valid) => {
    if (!valid) window.location.replace("/index.html");
  });

  const role = identity.role;
  const userId = identity.nama || identity.email;
  const cfg = ROLE_CONFIG[role];

  const badgeEl = document.getElementById("sidebarRoleBadge");
  const userEl = document.getElementById("userDisplay");
  const subEl = document.getElementById("roleSubtext");
  if (badgeEl) badgeEl.textContent = cfg.label;
  if (userEl) userEl.textContent = userId;
  if (subEl) subEl.textContent = cfg.sub;

  // Halaman khusus peran tertentu: <body data-roles="operator">
  const allowedRoles = (document.body.dataset.roles || "").split(",").map((r) => r.trim()).filter(Boolean);
  const pageAllowed = !allowedRoles.length || allowedRoles.includes(role);
  if (!pageAllowed) {
    const main = document.querySelector("main.content");
    if (main) {
      main.innerHTML = `<section class="page-card access-denied">
        <strong>Halaman ini khusus ${allowedRoles.join(" / ")}</strong>
        <span>Akun ${cfg.label} tidak memiliki akses ke menu ini.</span>
      </section>`;
    }
  }

  // Periode aktif di header sidebar (tabel periode).
  const periodeEl = document.getElementById("periodeLabel") || document.querySelector(".brand-text span");
  function refreshPeriodeLabel() {
    if (!periodeEl || !auth?.db) return;
    auth.db
      .from("periode")
      .select("tahun, semester")
      .eq("aktif", true)
      .maybeSingle()
      .then(({ data }) => {
        periodeEl.textContent = data
          ? `TP ${data.tahun} Smt ${data.semester === 1 ? "Ganjil" : "Genap"}`
          : "Periode belum diatur";
      });
  }
  refreshPeriodeLabel();

  // Ikon tab = logo madrasah (Profile Sekolah); disimpan di browser oleh assets/favicon.js
  function refreshFavicon() {
    if (!auth?.db || !window.CBT_FAVICON || !["operator", "guru"].includes(role)) return;
    auth.db.from("sekolah").select("logo").eq("id", 1).maybeSingle()
      .then(({ data, error }) => { if (!error) CBT_FAVICON.dari(data ? data.logo : null); }, () => {});
  }
  refreshFavicon();

  // 3. Route helper (root /namafile.html)
  function getMenuUrl(fullTitle) {
    const file = NORMALIZED_ROUTES[fullTitle];
    if (!file) return null;
    return new URL(file, window.location.origin).toString();
  }

  function navigateToMenu(fullTitle, fallbackEl, onFallbackSelect) {
    const targetUrl = getMenuUrl(fullTitle);
    if (targetUrl) {
      const groupTitle = fullTitle.includes(" / ") ? fullTitle.split(" / ")[0] : "";
      if (groupTitle) sessionStorage.setItem("cbt_open_group", groupTitle);
      sessionStorage.setItem("cbt_active_menu", fullTitle);
      window.location.href = targetUrl;
      return;
    }
    if (typeof onFallbackSelect === "function") {
      onFallbackSelect(fullTitle, fallbackEl);
    }
  }

  // 4. Deteksi halaman aktif di root
  const normalizedPath = normalizeRootPath(window.location.pathname);
  const effectivePath = normalizedPath === "/" ? "/dashboard.html" : normalizedPath;
  // satu halaman bisa ada di menu operator & guru (mis. Cetak): utamakan menu milik role ini
  const routeMatches = Object.entries(NORMALIZED_ROUTES).filter(([, route]) => route === effectivePath);
  const roleTitles = cfg.tree.filter((i) => !i.section).map((i) => i.title);
  const matchedEntry = routeMatches.find(([t]) => roleTitles.some((r) => t === r || t.startsWith(`${r} / `))) || routeMatches[0];
  const currentFile = matchedEntry?.[1] || effectivePath;
  // /dashboard.html dipakai "Dashboard" (operator) dan "Beranda" (guru/siswa):
  // ambil judul menu pertama milik role ini agar highlight-nya tepat.
  const initialActiveTitle =
    effectivePath === "/dashboard.html"
      ? (cfg.tree.find((i) => !i.section)?.title || "Dashboard")
      : matchedEntry?.[0] || sessionStorage.getItem("cbt_active_menu") || "Dashboard";

  // 5. Render sidebar tree
  const navList = document.getElementById("navList");
  const pageTitle = document.getElementById("pageTitle");
  const panelHeading = document.getElementById("panelHeading");
  const menuBtn = document.getElementById("menuBtn");
  const logoutBtn = document.getElementById("logoutBtn");
  const mobileMQ = window.matchMedia("(max-width: 900px)");

  function syncLogoutIcon() {
    if (!logoutBtn) return;
    const isMini = !mobileMQ.matches && document.body.classList.contains("sidebar-collapsed");
    logoutBtn.textContent = isMini ? "⎋" : "LOGOUT";
  }

  function syncMenuAria() {
    if (!menuBtn) return;
    const isOpen = mobileMQ.matches
      ? document.body.classList.contains("sidebar-open")
      : !document.body.classList.contains("sidebar-collapsed");
    menuBtn.setAttribute("aria-expanded", String(isOpen));
    syncLogoutIcon();
  }

  function applySavedSidebarState() {
    const collapsed = localStorage.getItem(SIDEBAR_STORAGE_KEY) === "true";
    if (!mobileMQ.matches) {
      document.body.classList.remove("sidebar-open");
      document.body.classList.toggle("sidebar-collapsed", collapsed);
    } else {
      document.body.classList.remove("sidebar-collapsed");
    }
    syncMenuAria();
  }

  function defaultSelectMenu(title, el) {
    navList?.querySelectorAll(".nav-btn").forEach((b) => b.classList.remove("active"));
    el?.classList.add("active");
    if (pageTitle) pageTitle.textContent = title;
    if (panelHeading) panelHeading.textContent = `${title} — ${cfg.label}`;
    if (mobileMQ.matches) {
      document.body.classList.remove("sidebar-open");
      syncMenuAria();
    }
  }

  const onMenuSelect = window.CBT_ON_MENU_SELECT || defaultSelectMenu;

  if (navList) {
    navList.innerHTML = "";
    const savedOpenGroup = sessionStorage.getItem("cbt_open_group") || "";

    cfg.tree.forEach((item) => {
      if (item.section) {
        const li = document.createElement("li");
        li.className = "nav-group";
        li.textContent = item.section;
        navList.appendChild(li);
        return;
      }

      const li = document.createElement("li");
      if (item.children?.length) {
        const shouldOpen =
          Boolean(item.open) ||
          savedOpenGroup === item.title ||
          initialActiveTitle.startsWith(`${item.title} / `);
        li.className = `nav-group-item ${shouldOpen ? "open" : ""}`;

        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "nav-btn";
        btn.title = item.title;
        btn.innerHTML = `<span class="nav-btn-left"><span class="nav-icon">${item.icon}</span><span class="nav-label">${item.title}</span></span><span class="chev">▸</span>`;
        btn.addEventListener("click", () => {
          if (!mobileMQ.matches && document.body.classList.contains("sidebar-collapsed")) {
            document.body.classList.remove("sidebar-collapsed");
            localStorage.setItem(SIDEBAR_STORAGE_KEY, "false");
            li.classList.add("open");
            syncMenuAria();
            return;
          }
          li.classList.toggle("open");
        });

        const sub = document.createElement("ul");
        sub.className = "submenu";
        item.children.forEach((child) => {
          const fullTitle = `${item.title} / ${child}`;
          const subLi = document.createElement("li");
          const subBtn = document.createElement("button");
          subBtn.type = "button";
          subBtn.className = `nav-btn ${initialActiveTitle === fullTitle ? "active" : ""}`;
          subBtn.title = child;
          subBtn.innerHTML = `<span class="nav-btn-left"><span class="nav-label">${child}</span></span>`;
          subBtn.addEventListener("click", () => navigateToMenu(fullTitle, subBtn, onMenuSelect));
          subLi.appendChild(subBtn);
          sub.appendChild(subLi);
        });

        li.append(btn, sub);
      } else {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `nav-btn ${initialActiveTitle === item.title ? "active" : ""}`;
        btn.title = item.title;
        btn.innerHTML = `<span class="nav-btn-left"><span class="nav-icon">${item.icon}</span><span class="nav-label">${item.title}</span></span>`;
        btn.addEventListener("click", () => navigateToMenu(item.title, btn, onMenuSelect));
        li.appendChild(btn);
        if (item.wali) {
          li.dataset.wali = "1";
          li.hidden = sessionStorage.getItem("cbt_wali") !== "1" && initialActiveTitle !== item.title;
        }
      }
      navList.appendChild(li);
    });
  }

  // menu khusus wali kelas: tampil bila guru ini wali sebuah kelas (kelas.wali_guru_id)
  if (role === "guru" && auth?.db && navList?.querySelector("[data-wali]")) {
    auth.db.rpc("wali_kelas_saya").then(({ data, error }) => {
      if (error) return;
      const wali = Array.isArray(data) && data.length > 0;
      sessionStorage.setItem("cbt_wali", wali ? "1" : "0");
      navList.querySelectorAll("[data-wali]").forEach((li) => (li.hidden = !wali));
    }, () => {});
  }

  if (pageTitle && effectivePath !== "/dashboard.html") {
    pageTitle.textContent = initialActiveTitle;
  }

  // 6. Mini rail hover flyout
  const flyout = document.createElement("div");
  flyout.className = "mini-flyout";
  flyout.setAttribute("role", "menu");
  document.body.appendChild(flyout);

  let hideTimer = null;
  let activeAnchorBtn = null;

  function isMiniRailActive() {
    return !mobileMQ.matches && document.body.classList.contains("sidebar-collapsed");
  }

  function clearHideTimer() {
    if (hideTimer) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
  }

  function hideFlyout() {
    clearHideTimer();
    flyout.classList.remove("show");
    flyout.innerHTML = "";
    activeAnchorBtn = null;
  }

  function openFlyout(item, anchorBtn) {
    if (!isMiniRailActive()) return;
    clearHideTimer();

    const rect = anchorBtn.getBoundingClientRect();
    const hasChildren = Array.isArray(item.children) && item.children.length > 0;

    let html = `<div class="mini-flyout-title">${item.icon ? `${item.icon} ` : ""}${item.title}</div>`;
    if (hasChildren) {
      item.children.forEach((child) => {
        const fullTitle = `${item.title} / ${child}`;
        const isActive = initialActiveTitle === fullTitle;
        html += `<button type="button" class="nav-btn ${isActive ? "active" : ""}" data-flyout-title="${fullTitle}">${child}</button>`;
      });
    } else {
      const isActive = initialActiveTitle === item.title;
      html += `<button type="button" class="nav-btn ${isActive ? "active" : ""}" data-flyout-title="${item.title}">Buka ${item.title}</button>`;
    }

    flyout.innerHTML = html;
    flyout.classList.add("show");
    activeAnchorBtn = anchorBtn;

    const top = Math.min(Math.max(12, rect.top), window.innerHeight - flyout.offsetHeight - 12);
    flyout.style.top = `${top}px`;

    flyout.querySelectorAll("[data-flyout-title]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const targetTitle = btn.getAttribute("data-flyout-title");
        hideFlyout();
        navigateToMenu(targetTitle, anchorBtn, onMenuSelect);
      });
    });
  }

  if (navList) {
    const topItems = cfg.tree.filter((i) => !i.section);
    const topLis = Array.from(navList.children).filter((li) => !li.classList.contains("nav-group"));
    topItems.forEach((item, idx) => {
      const li = topLis[idx];
      const anchorBtn = li?.querySelector(":scope > .nav-btn");
      if (!li || !anchorBtn) return;
      li.addEventListener("mouseenter", () => openFlyout(item, anchorBtn));
      li.addEventListener("mouseleave", () => {
        hideTimer = setTimeout(hideFlyout, 140);
      });
    });
  }

  flyout.addEventListener("mouseenter", clearHideTimer);
  flyout.addEventListener("mouseleave", () => {
    hideTimer = setTimeout(hideFlyout, 120);
  });

  // 7. Toggle & lifecycle events
  applySavedSidebarState();
  mobileMQ.addEventListener("change", () => {
    hideFlyout();
    applySavedSidebarState();
  });

  menuBtn?.addEventListener("click", () => {
    hideFlyout();
    if (mobileMQ.matches) {
      document.body.classList.toggle("sidebar-open");
    } else {
      const collapsed = document.body.classList.toggle("sidebar-collapsed");
      localStorage.setItem(SIDEBAR_STORAGE_KEY, String(collapsed));
    }
    syncMenuAria();
  });

  window.addEventListener("resize", hideFlyout);
  window.addEventListener("scroll", hideFlyout, true);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      hideFlyout();
      if (mobileMQ.matches && document.body.classList.contains("sidebar-open")) {
        document.body.classList.remove("sidebar-open");
        syncMenuAria();
      }
    }
  });
  document.addEventListener("click", (e) => {
    if (!flyout.contains(e.target) && e.target !== activeAnchorBtn && !activeAnchorBtn?.contains(e.target)) {
      hideFlyout();
    }
  });

  logoutBtn?.addEventListener("click", async () => {
    logoutBtn.disabled = true;
    try {
      await auth.logout();
    } finally {
      window.location.replace("/index.html");
    }
  });

  // Expose kecil untuk halaman spesifik (mis. dashboard.html)
  window.CBT_LAYOUT = {
    role,
    userId,
    config: cfg,
    routes: NORMALIZED_ROUTES,
    getMenuUrl,
    navigateToMenu,
    pageAllowed,
    refreshPeriodeLabel,
    refreshFavicon
  };

  // popup pengumuman baru (operator & guru)
  if (pageAllowed && ["operator", "guru"].includes(role) && auth?.db) {
    const s = document.createElement("script");
    s.src = "/assets/pengumuman.js?v=1";
    document.body.appendChild(s);
  }
})();
