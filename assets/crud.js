// A-CBT — mesin halaman data (tambah / edit / hapus / cari) di atas Supabase.
// Dipakai halaman Data Umum. Butuh: supabase-client.js (CBT_AUTH) + layout.js.
//
// CBT_CRUD.mount({
//   el, table, title, subtitle, entity,         // entity: "mata pelajaran"
//   select: "*",                                 // kolom/relasi Supabase
//   order: [["nama", true]],                     // [kolom, ascending]
//   columns: [{ label, value: (row) => teks, html: (row) => html }],
//   fields:  [{ name, label, type, required, placeholder, help, options, pattern, patternMessage }],
//   search:  (row) => teks yang dicari,
//   beforeSave: (payload, row) => payload        // boleh throw new Error("pesan")
// })
(() => {
  const esc = (v) =>
    String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // ---------- Notifikasi ----------
  function toast(message, isError = false) {
    let wrap = document.querySelector(".toast-wrap");
    if (!wrap) {
      wrap = document.createElement("div");
      wrap.className = "toast-wrap";
      document.body.appendChild(wrap);
    }
    const el = document.createElement("div");
    el.className = `toast ${isError ? "error" : ""}`;
    el.setAttribute("role", "status");
    el.textContent = message;
    wrap.appendChild(el);
    setTimeout(() => el.remove(), isError ? 6000 : 3000);
  }

  // ---------- Pesan error Supabase/Postgres yang ramah ----------
  function friendlyError(error, entity = "data") {
    if (!error) return "";
    switch (error.code) {
      case "23505":
        return `Gagal: ${entity} dengan kode/nama ini sudah ada.`;
      case "23503":
        return `Tidak bisa: ${entity} ini masih dipakai oleh data lain. Hapus atau ubah data yang memakainya dulu.`;
      case "23514":
      case "22P02":
        return "Format isian tidak valid. Periksa kembali.";
      case "23502":
        return "Ada isian wajib yang masih kosong.";
      case "42501":
        return "Akun Anda tidak punya izin untuk tindakan ini.";
      case "PGRST205":
      case "42P01":
        return "Tabel belum ada di database. Jalankan SQL pembaruan terlebih dahulu.";
      default:
        if (/failed to fetch|network/i.test(error.message || "")) {
          return "Tidak dapat terhubung ke server. Periksa koneksi internet.";
        }
        return `Terjadi kesalahan: ${error.message || error}`;
    }
  }

  // ---------- Modal ----------
  function createModal() {
    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop";
    backdrop.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true">
        <div class="modal-head"></div>
        <div class="modal-body"></div>
        <div class="modal-foot"></div>
      </div>`;
    document.body.appendChild(backdrop);
    const close = () => backdrop.classList.remove("open");
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) close();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && backdrop.classList.contains("open")) close();
    });
    return {
      el: backdrop,
      head: backdrop.querySelector(".modal-head"),
      body: backdrop.querySelector(".modal-body"),
      foot: backdrop.querySelector(".modal-foot"),
      open: () => backdrop.classList.add("open"),
      close
    };
  }

  let confirmModal = null;
  function confirmDialog({ title, message, okText = "Hapus", danger = true }) {
    confirmModal ||= createModal();
    return new Promise((resolve) => {
      confirmModal.head.textContent = title;
      confirmModal.body.innerHTML = `<p>${message}</p>`;
      confirmModal.foot.innerHTML = `
        <button type="button" class="btn btn-ghost" data-act="no">Batal</button>
        <button type="button" class="btn ${danger ? "btn-danger" : "btn-solid"}" data-act="yes">${esc(okText)}</button>`;
      const done = (val) => {
        confirmModal.close();
        resolve(val);
      };
      confirmModal.foot.querySelector('[data-act="no"]').onclick = () => done(false);
      confirmModal.foot.querySelector('[data-act="yes"]').onclick = () => done(true);
      confirmModal.open();
      confirmModal.foot.querySelector('[data-act="no"]').focus();
    });
  }

  // ---------- Form field ----------
  async function resolveOptions(field) {
    if (typeof field.options === "function") return await field.options();
    return field.options || [];
  }

  function fieldHtml(field, value, options) {
    const id = `f_${field.name}`;
    const req = field.required ? ' <span class="req">*</span>' : "";
    const help = field.help ? `<small>${esc(field.help)}</small>` : "";

    if (field.type === "checkbox") {
      return `<div class="field field-check">
        <input type="checkbox" id="${id}" name="${field.name}" ${value ? "checked" : ""} />
        <label for="${id}">${esc(field.label)}</label></div>`;
    }

    if (field.type === "select") {
      const opts = [`<option value="">${esc(field.placeholder || "— Pilih —")}</option>`]
        .concat(
          options.map(
            (o) => `<option value="${esc(o.value)}" ${String(o.value) === String(value ?? "") ? "selected" : ""}>${esc(o.label)}</option>`
          )
        )
        .join("");
      return `<div class="field"><label for="${id}">${esc(field.label)}${req}</label>
        <select class="field-input" id="${id}" name="${field.name}">${opts}</select>${help}</div>`;
    }

    const type = ["number", "date", "time"].includes(field.type) ? field.type : "text";
    if (field.type === "time" && value) value = String(value).slice(0, 5);
    return `<div class="field"><label for="${id}">${esc(field.label)}${req}</label>
      <input class="field-input" type="${type}" id="${id}" name="${field.name}"
        value="${esc(value ?? "")}" placeholder="${esc(field.placeholder || "")}"
        ${field.inputmode ? `inputmode="${field.inputmode}"` : ""} autocomplete="off" />${help}</div>`;
  }

  function readField(form, field) {
    const input = form.querySelector(`[name="${field.name}"]`);
    if (field.type === "checkbox") return input.checked;
    const raw = input.value.trim();
    if (raw === "") return null;
    if (field.type === "number" || field.numeric) return Number(raw);
    return field.uppercase ? raw.toUpperCase() : raw;
  }

  // ---------- Mount ----------
  function mount(opts) {
    const auth = window.CBT_AUTH;
    const layout = window.CBT_LAYOUT;
    if (!auth || !layout || !layout.pageAllowed) return null;
    const db = auth.db;
    const entity = opts.entity || "data";

    opts.el.innerHTML = `
      <section class="page-card">
        <div class="page-card-head">
          <div>
            <h2>${esc(opts.title)}</h2>
            ${opts.subtitle ? `<p>${esc(opts.subtitle)}</p>` : ""}
          </div>
          <div class="toolbar">
            <input type="search" class="search-input" placeholder="Cari ${esc(entity)}..." aria-label="Cari" />
            ${(opts.filters || [])
              .map(
                (f, i) =>
                  `<select class="field-input filter-select" data-filter="${i}" aria-label="${esc(f.label)}">
                    <option value="">${esc(f.label)}</option></select>`
              )
              .join("")}
            <button type="button" class="btn btn-ghost" data-act="reload" title="Muat ulang">↻</button>
            ${(opts.actions || [])
              .map((a, i) => `<button type="button" class="btn btn-ghost" data-action="${i}">${esc(a.label)}</button>`)
              .join("")}
            <button type="button" class="btn btn-solid" data-act="add">+ Tambah</button>
          </div>
        </div>
        <div class="data-table-wrap">
          <table class="data-table">
            <thead><tr>
              <th class="col-no">No</th>
              ${opts.columns.map((c) => `<th>${esc(c.label)}</th>`).join("")}
              <th class="col-actions">Aksi</th>
            </tr></thead>
            <tbody></tbody>
          </table>
        </div>
        <div class="table-foot"></div>
      </section>`;

    const tbody = opts.el.querySelector("tbody");
    const foot = opts.el.querySelector(".table-foot");
    const searchInput = opts.el.querySelector(".search-input");
    const colspan = opts.columns.length + 2;
    const modal = createModal();
    let rows = [];

    function setState(text) {
      tbody.innerHTML = `<tr><td colspan="${colspan}" class="table-state">${text}</td></tr>`;
    }

    const filterSelects = [...opts.el.querySelectorAll("[data-filter]")];

    // Pembagian halaman: ukuran disimpan per tabel di browser ini.
    const PAGE_KEY = `cbt_pagesize_${opts.table}`;
    let pageSize = Number(localStorage.getItem(PAGE_KEY)) || 25;
    let page = 0;
    let lastQuery = "";

    function render() {
      const q = searchInput.value.trim().toLowerCase();
      const filterKey = q + "|" + filterSelects.map((s) => s.value).join("|");
      if (filterKey !== lastQuery) {
        page = 0;
        lastQuery = filterKey;
      }
      const active = filterSelects
        .map((sel) => ({ f: opts.filters[Number(sel.dataset.filter)], v: sel.value }))
        .filter((x) => x.v !== "");
      const shown = rows.filter(
        (r) =>
          active.every(({ f, v }) => String(f.value ? f.value(r) : r[f.key] ?? "") === v) &&
          (!q || (opts.search ? opts.search(r) : JSON.stringify(r)).toLowerCase().includes(q))
      );
      const filtered = q || active.length;
      const pages = pageSize ? Math.max(1, Math.ceil(shown.length / pageSize)) : 1;
      page = Math.min(page, pages - 1);
      const start = pageSize ? page * pageSize : 0;
      const visible = pageSize ? shown.slice(start, start + pageSize) : shown;

      if (!rows.length) {
        setState(`Belum ada ${esc(entity)}. Klik <b>+ Tambah</b> untuk menambahkan.`);
      } else if (!shown.length) {
        setState(`Tidak ada ${esc(entity)} yang cocok dengan pencarian/filter.`);
      } else {
        tbody.innerHTML = visible
          .map(
            (r, i) => `<tr>
              <td class="col-no">${start + i + 1}</td>
              ${opts.columns.map((c) => `<td>${c.html ? c.html(r) : esc(c.value(r))}</td>`).join("")}
              <td class="col-actions"><div class="row-actions">
                ${(opts.rowActions || [])
                  .map((a, j) => `<button type="button" class="btn btn-sm ${a.cls || "btn-ghost"}" data-row-action="${j}" data-id="${r.id}">${esc(a.label)}</button>`)
                  .join("")}
                <button type="button" class="btn btn-sm btn-icon-edit" data-edit="${r.id}">Edit</button>
                <button type="button" class="btn btn-sm btn-icon-del" data-del="${r.id}">Hapus</button>
              </div></td>
            </tr>`
          )
          .join("");
      }
      if (opts.afterRender) opts.afterRender(tbody, visible);
      const total = filtered ? `${shown.length} dari ${rows.length} ${entity}` : `Total ${rows.length} ${entity}`;
      const range = shown.length && pageSize && shown.length > pageSize ? ` • menampilkan ${start + 1}–${start + visible.length}` : "";
      foot.innerHTML = `<span>${esc(total + range)}</span>
        <div class="pager">
          <select aria-label="Baris per halaman" data-pg="size">
            ${[10, 25, 50, 100, 0].map((n) => `<option value="${n}" ${n === pageSize ? "selected" : ""}>${n ? `${n} / halaman` : "Semua"}</option>`).join("")}
          </select>
          <button type="button" data-pg="prev" ${page <= 0 ? "disabled" : ""} aria-label="Sebelumnya">‹</button>
          <span>${page + 1} / ${pages}</span>
          <button type="button" data-pg="next" ${page >= pages - 1 ? "disabled" : ""} aria-label="Berikutnya">›</button>
        </div>`;
    }

    foot.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-pg]");
      if (!b || b.disabled) return;
      page += b.dataset.pg === "next" ? 1 : -1;
      render();
      opts.el.querySelector(".data-table-wrap").scrollTop = 0;
    });
    foot.addEventListener("change", (e) => {
      if (e.target.dataset.pg !== "size") return;
      pageSize = Number(e.target.value);
      localStorage.setItem(PAGE_KEY, String(pageSize));
      page = 0;
      render();
    });

    async function load() {
      setState("Memuat data...");
      let query = db.from(opts.table).select(opts.select || "*");
      (opts.order || [["id", true]]).forEach(([col, asc]) => {
        query = query.order(col, { ascending: asc });
      });
      const { data, error } = await query;
      if (error) {
        setState(esc(friendlyError(error, entity)));
        foot.textContent = "";
        return;
      }
      rows = data || [];
      render();
    }

    async function openForm(row = null) {
      modal.head.textContent = row ? `Edit ${entity}` : `Tambah ${entity}`;
      modal.body.innerHTML = `<div class="table-state">Memuat formulir...</div>`;
      modal.foot.innerHTML = "";
      modal.open();

      const optionLists = await Promise.all(opts.fields.map((f) => (f.type === "select" ? resolveOptions(f) : [])));
      const values = row || opts.defaults || {};
      modal.body.innerHTML = `<form novalidate>
          ${opts.fields.map((f, i) => fieldHtml(f, values[f.name], optionLists[i])).join("")}
          <div class="form-error" role="alert"></div>
        </form>`;
      modal.foot.innerHTML = `
        <button type="button" class="btn btn-ghost" data-act="cancel">Batal</button>
        <button type="button" class="btn btn-solid" data-act="save">Simpan</button>`;

      const form = modal.body.querySelector("form");
      const errBox = modal.body.querySelector(".form-error");
      const saveBtn = modal.foot.querySelector('[data-act="save"]');
      const showErr = (msg) => {
        errBox.textContent = msg;
        errBox.classList.toggle("show", Boolean(msg));
      };

      modal.foot.querySelector('[data-act="cancel"]').onclick = modal.close;
      form.addEventListener("submit", (e) => {
        e.preventDefault();
        saveBtn.click();
      });
      form.querySelector("input, select")?.focus();

      saveBtn.onclick = async () => {
        showErr("");
        let payload = {};
        for (const f of opts.fields) {
          const v = readField(form, f);
          if (f.required && (v === null || v === "")) {
            showErr(`${f.label} wajib diisi.`);
            return;
          }
          if (v !== null && f.pattern && !f.pattern.test(String(v))) {
            showErr(f.patternMessage || `${f.label} tidak sesuai format.`);
            return;
          }
          payload[f.name] = v;
        }
        try {
          if (opts.beforeSave) payload = await opts.beforeSave(payload, row);
        } catch (err) {
          showErr(err.message);
          return;
        }

        saveBtn.disabled = true;
        saveBtn.textContent = "Menyimpan...";
        const { error } = row
          ? await db.from(opts.table).update(payload).eq("id", row.id)
          : await db.from(opts.table).insert(payload);
        saveBtn.disabled = false;
        saveBtn.textContent = "Simpan";

        if (error) {
          showErr(friendlyError(error, entity));
          return;
        }
        modal.close();
        toast(row ? `${capitalize(entity)} diperbarui.` : `${capitalize(entity)} ditambahkan.`);
        load();
      };
    }

    async function remove(row) {
      if (opts.onDelete) return opts.onDelete(row, { reload: load });
      const label = opts.label ? opts.label(row) : row.nama || row.kode || `#${row.id}`;
      const ok = await confirmDialog({
        title: `Hapus ${entity}?`,
        message: `<b>${esc(label)}</b> akan dihapus permanen. Lanjutkan?`
      });
      if (!ok) return;
      const { error } = await db.from(opts.table).delete().eq("id", row.id);
      if (error) {
        toast(friendlyError(error, entity), true);
        return;
      }
      toast(`${capitalize(entity)} dihapus.`);
      load();
    }

    tbody.addEventListener("click", (e) => {
      const ra = e.target.closest("[data-row-action]");
      if (ra) {
        const r = rows.find((x) => String(x.id) === ra.dataset.id);
        if (r) opts.rowActions[Number(ra.dataset.rowAction)].onClick(r, api);
        return;
      }
      const editId = e.target.closest("[data-edit]")?.dataset.edit;
      const delId = e.target.closest("[data-del]")?.dataset.del;
      const row = rows.find((r) => String(r.id) === String(editId ?? delId));
      if (!row) return;
      if (editId) openForm(row);
      else remove(row);
    });
    opts.el.querySelector('[data-act="add"]').onclick = () => openForm();
    opts.el.querySelector('[data-act="reload"]').onclick = load;
    searchInput.addEventListener("input", render);

    const api = { reload: load, render, getRows: () => rows };

    filterSelects.forEach((sel) => {
      const f = opts.filters[Number(sel.dataset.filter)];
      resolveOptions(f).then((list) => {
        sel.insertAdjacentHTML(
          "beforeend",
          list.map((o) => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join("")
        );
      });
      sel.addEventListener("change", render);
    });

    opts.el.querySelectorAll("[data-action]").forEach((btn) => {
      btn.onclick = () => opts.actions[Number(btn.dataset.action)].onClick(api);
    });

    load();
    return api;
  }

  const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);

  // Tinggi tabel = sisa layar di bawah posisi tabel, supaya halaman tidak perlu
  // di-scroll dan scrollbar samping tabel selalu kelihatan.
  function fitTables() {
    document.querySelectorAll(".data-table-wrap").forEach((w) => {
      if (w.closest(".modal")) return;
      const top = w.getBoundingClientRect().top + window.scrollY;
      const foot = w.nextElementSibling?.classList.contains("table-foot") ? w.nextElementSibling.offsetHeight : 0;
      w.style.maxHeight = `max(320px, calc(100dvh - ${Math.round(top + foot + 26)}px))`;
    });
  }
  let fitTimer = null;
  const scheduleFit = () => {
    clearTimeout(fitTimer);
    fitTimer = setTimeout(fitTables, 60);
  };
  window.addEventListener("resize", scheduleFit);
  window.addEventListener("load", scheduleFit);
  new MutationObserver(scheduleFit).observe(document.documentElement, { childList: true, subtree: true });
  // sidebar dilipat/dibuka mengubah lebar → toolbar bisa pindah baris
  new MutationObserver(() => setTimeout(fitTables, 320)).observe(document.body, { attributes: true, attributeFilter: ["class"] });

  window.CBT_CRUD = { mount, toast, confirmDialog, createModal, friendlyError, esc };
})();
