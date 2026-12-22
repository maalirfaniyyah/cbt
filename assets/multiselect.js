// A-CBT — pilihan ganda berbentuk chip (ketik untuk mencari, klik untuk memilih).
// CBT_MULTI.create(el, { options: [{value, label}], value: [], placeholder, onChange })
//   → { get(), set(values), el }
(() => {
  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

  function create(el, { options = [], value = [], placeholder = "Pilih...", onChange } = {}) {
    let selected = value.map(String).filter((v) => options.some((o) => String(o.value) === v));
    el.classList.add("ms");
    el.innerHTML = `<div class="ms-box"><span class="ms-chips"></span><input class="ms-input" type="text" autocomplete="off" /></div>
      <div class="ms-list" hidden></div>`;
    const box = el.querySelector(".ms-box");
    const chips = el.querySelector(".ms-chips");
    const input = el.querySelector(".ms-input");
    const list = el.querySelector(".ms-list");
    let active = 0;

    const labelOf = (v) => options.find((o) => String(o.value) === v)?.label ?? v;
    const changed = () => onChange?.(api.get());

    function renderChips() {
      chips.innerHTML = selected
        .map((v) => `<span class="ms-chip">${esc(labelOf(v))}<button type="button" data-rm="${esc(v)}" aria-label="Hapus">×</button></span>`)
        .join("");
      input.placeholder = selected.length ? "" : placeholder;
    }

    function matches() {
      const q = input.value.trim().toLowerCase();
      return options.filter((o) => !selected.includes(String(o.value)) && (!q || o.label.toLowerCase().includes(q)));
    }

    function renderList() {
      const m = matches();
      active = Math.min(active, Math.max(m.length - 1, 0));
      list.innerHTML = m.length
        ? m.map((o, i) => `<div class="ms-opt ${i === active ? "on" : ""}" data-v="${esc(o.value)}">${esc(o.label)}</div>`).join("")
        : `<div class="ms-empty">${options.length && !input.value ? "Semua sudah dipilih" : "Tidak ditemukan"}</div>`;
      list.hidden = false;
    }

    function add(v) {
      if (!selected.includes(v)) selected.push(v);
      input.value = "";
      renderChips();
      renderList();
      changed();
    }

    box.addEventListener("click", (e) => {
      const rm = e.target.closest("[data-rm]");
      if (rm) {
        selected = selected.filter((v) => v !== rm.dataset.rm);
        renderChips();
        if (!list.hidden) renderList();
        changed();
        return;
      }
      input.focus();
    });
    input.addEventListener("focus", renderList);
    input.addEventListener("input", () => {
      active = 0;
      renderList();
    });
    input.addEventListener("keydown", (e) => {
      const m = matches();
      if (e.key === "ArrowDown") active = Math.min(active + 1, m.length - 1);
      else if (e.key === "ArrowUp") active = Math.max(active - 1, 0);
      else if (e.key === "Enter") {
        e.preventDefault();
        if (m[active]) add(String(m[active].value));
        return;
      } else if (e.key === "Backspace" && !input.value && selected.length) {
        selected.pop();
        renderChips();
        changed();
      } else if (e.key === "Escape") {
        list.hidden = true;
        return;
      } else return;
      e.preventDefault?.();
      renderList();
    });
    list.addEventListener("mousedown", (e) => {
      e.preventDefault(); // jangan sampai input kehilangan fokus
      const opt = e.target.closest("[data-v]");
      if (opt) add(opt.dataset.v);
    });
    input.addEventListener("blur", () => setTimeout(() => (list.hidden = true), 120));

    const api = {
      el,
      get: () => [...selected],
      set(values) {
        selected = values.map(String).filter((v) => options.some((o) => String(o.value) === v));
        renderChips();
        changed();
      }
    };
    renderChips();
    return api;
  }

  window.CBT_MULTI = { create };
})();
