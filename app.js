const STORAGE_SAVED_KEY = "vinted_cz_deals_saved_v1";
const STORAGE_THEME_KEY = "vinted_cz_deals_theme_v1";

const CATEGORIES = ["All", "Outerwear", "Hoodies & Sweaters", "Pants & Jeans", "Tops & Shirts", "Other"];
const SIZES = ["All", "XS", "S", "M", "L", "XL", "XXL"];

const state = {
  payload: null,
  items: [],
  mode: "topfav_price",
  topN: 30,
  maxPrice: 99999,
  category: "All",
  size: "All",
  query: "",
  paretoOnly: false,
  chartOpen: false,
  savedIds: new Set(loadSavedIds()),
  modalItemId: null,
  highlightedId: null,
};

function loadSavedIds() {
  try {
    const raw = localStorage.getItem(STORAGE_SAVED_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.map(Number).filter(Number.isFinite) : [];
  } catch {
    return [];
  }
}

function persistSavedIds() {
  try {
    localStorage.setItem(STORAGE_SAVED_KEY, JSON.stringify([...state.savedIds]));
  } catch {
    // ignore storage quota / private mode
  }
}

function initTheme() {
  const stored = localStorage.getItem(STORAGE_THEME_KEY);
  const prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  const theme = stored || (prefersDark ? "dark" : "light");
  applyTheme(theme);
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const btn = document.getElementById("themeToggleBtn");
  if (btn) btn.textContent = theme === "dark" ? "Light Mode" : "Dark Mode";
  try {
    localStorage.setItem(STORAGE_THEME_KEY, theme);
  } catch {
    // ignore
  }
}

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (m) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[m]));
}

function fmtPrice(n) {
  return `${Math.round(n).toLocaleString("cs-CZ")} Kč`;
}

function fmtAge(hours) {
  if (!Number.isFinite(hours)) return "recent";
  if (hours < 24) return `${hours}h ago`;
  return `${(hours / 24).toFixed(1)}d ago`;
}

function fmtPragueDate(iso) {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Prague",
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function computePareto(list) {
  const byPrice = [...list].sort((a, b) => a.price - b.price || b.favourites - a.favourites);
  const set = new Set();
  const points = [];
  let bestFav = -1;
  for (const item of byPrice) {
    if (item.favourites > bestFav) {
      set.add(item.id);
      points.push(item);
      bestFav = item.favourites;
    }
  }
  return { set, points };
}

function getFilteredAndRanked() {
  const q = state.query.trim().toLowerCase();

  let filtered = state.items.filter((item) => {
    if (state.mode === "saved" && !state.savedIds.has(item.id)) return false;
    if (item.price > state.maxPrice) return false;
    if (state.category !== "All" && item.category !== state.category) return false;
    if (state.size !== "All") {
      if (state.size === "XXL") {
        if (!["XXL", "XXXL"].includes(item.size)) return false;
      } else if (item.size !== state.size) {
        return false;
      }
    }
    if (q) {
      const hay = `${item.title} ${item.brand} ${item.seller} ${item.category}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const pareto = computePareto(filtered);
  if (state.paretoOnly) {
    filtered = filtered.filter((item) => pareto.set.has(item.id));
  }

  let shown;
  if (state.mode === "topfav_price") {
    const topPool = [...filtered]
      .sort((a, b) => b.favourites - a.favourites || a.price - b.price)
      .slice(0, state.topN);
    shown = topPool.sort((a, b) => a.price - b.price || b.favourites - a.favourites);
  } else if (state.mode === "value") {
    shown = [...filtered].sort((a, b) => (b.favourites / b.price) - (a.favourites / a.price) || b.favourites - a.favourites);
  } else if (state.mode === "favs") {
    shown = [...filtered].sort((a, b) => b.favourites - a.favourites || a.price - b.price);
  } else if (state.mode === "price") {
    shown = [...filtered].sort((a, b) => a.price - b.price || b.favourites - a.favourites);
  } else if (state.mode === "newest") {
    shown = [...filtered].sort((a, b) => a.ageHours - b.ageHours || b.favourites - a.favourites);
  } else {
    // saved shortlist sorted cheapest first
    shown = [...filtered].sort((a, b) => a.price - b.price || b.favourites - a.favourites);
  }

  return { filtered, shown, pareto };
}

function hasActiveFilters() {
  return (
    state.maxPrice < 99999 ||
    state.category !== "All" ||
    state.size !== "All" ||
    state.query.trim() !== "" ||
    state.paretoOnly ||
    state.mode === "saved"
  );
}

function toggleSaved(id) {
  if (state.savedIds.has(id)) {
    state.savedIds.delete(id);
  } else {
    state.savedIds.add(id);
  }
  persistSavedIds();
  render();
  if (state.modalItemId === id) {
    updateModalSaveButton(id);
  }
}

function renderChips() {
  const catWrap = document.getElementById("categoryChips");
  catWrap.innerHTML = CATEGORIES.map((c) => `
    <button type="button" class="chip ${state.category === c ? "is-active" : ""}" data-cat="${esc(c)}">
      ${esc(c)}
    </button>
  `).join("");
  catWrap.querySelectorAll("button").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.category = btn.dataset.cat;
      render();
    });
  });

  const sizeWrap = document.getElementById("sizeChips");
  sizeWrap.innerHTML = SIZES.map((s) => `
    <button type="button" class="chip ${state.size === s ? "is-active" : ""}" data-size="${esc(s)}">
      ${esc(s)}
    </button>
  `).join("");
  sizeWrap.querySelectorAll("button").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.size = btn.dataset.size;
      render();
    });
  });
}

function renderScatter(filtered, shown, pareto) {
  if (!state.chartOpen) return;
  const svg = document.getElementById("scatterSvg");
  const W = 960;
  const H = 250;
  const pad = { top: 18, right: 24, bottom: 34, left: 52 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;

  const maxP = Math.max(500, Math.ceil(Math.max(...state.items.map((x) => x.price), 500) / 500) * 500);
  const maxF = Math.max(100, Math.ceil(Math.max(...state.items.map((x) => x.favourites), 100) / 50) * 50);

  const xPos = (p) => pad.left + (Math.min(p, maxP) / maxP) * plotW;
  const yPos = (f) => pad.top + plotH - (f / maxF) * plotH;

  const shownIds = new Set(shown.map((x) => x.id));
  const filteredIds = new Set(filtered.map((x) => x.id));

  let markup = "";
  for (let i = 0; i <= 4; i++) {
    const val = Math.round((maxF / 4) * i);
    const y = yPos(val);
    markup += `<line x1="${pad.left}" y1="${y}" x2="${W - pad.right}" y2="${y}" stroke="var(--border)" stroke-width="1" />`;
    markup += `<text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" fill="var(--text-muted)" font-size="11" font-family="var(--font-mono)">${val}</text>`;
  }

  for (let i = 0; i <= 5; i++) {
    const val = Math.round((maxP / 5) * i);
    const x = xPos(val);
    markup += `<line x1="${x}" y1="${pad.top}" x2="${x}" y2="${pad.top + plotH}" stroke="var(--border)" stroke-width="1" stroke-dasharray="2,4" />`;
    markup += `<text x="${x}" y="${H - 10}" text-anchor="middle" fill="var(--text-muted)" font-size="11" font-family="var(--font-mono)">${val} Kč</text>`;
  }

  if (pareto.points.length >= 2) {
    const d = pareto.points
      .map((pt, idx) => `${idx === 0 ? "M" : "L"}${xPos(pt.price).toFixed(1)},${yPos(pt.favourites).toFixed(1)}`)
      .join(" ");
    markup += `<path d="${d}" fill="none" stroke="var(--frontier)" stroke-width="2" stroke-dasharray="5,4" opacity="0.85" />`;
  }

  const ordered = [...state.items].sort((a, b) => {
    const rank = (x) => (pareto.set.has(x.id) ? 3 : shownIds.has(x.id) ? 2 : filteredIds.has(x.id) ? 1 : 0);
    return rank(a) - rank(b);
  });

  for (const item of ordered) {
    const isPareto = pareto.set.has(item.id);
    const isShown = shownIds.has(item.id);
    const cx = xPos(item.price).toFixed(1);
    const cy = yPos(item.favourites).toFixed(1);
    const r = isPareto ? 5.5 : isShown ? 4.5 : 3;
    const fill = isPareto ? "var(--frontier)" : isShown ? "var(--primary)" : "var(--text-muted)";
    const opacity = isPareto ? 1 : isShown ? 0.82 : 0.25;
    markup += `<circle data-id="${item.id}" cx="${cx}" cy="${cy}" r="${r}" fill="${fill}" opacity="${opacity}" stroke="${isPareto ? "var(--bg-elevated)" : "none"}" stroke-width="${isPareto ? 1.5 : 0}" style="cursor:pointer" />`;
  }

  svg.innerHTML = markup;

  const tooltip = document.getElementById("chartTooltip");
  svg.querySelectorAll("circle").forEach((dot) => {
    const item = state.items.find((x) => x.id === Number(dot.dataset.id));
    if (!item) return;
    dot.addEventListener("mouseenter", (e) => {
      const rect = svg.getBoundingClientRect();
      tooltip.innerHTML = `
        <div style="font-weight:700;margin-bottom:2px;">${esc(item.title.slice(0, 62))}${item.title.length > 62 ? "…" : ""}</div>
        <div style="color:var(--text-muted);margin-bottom:4px;">${esc(item.brand)} · Size ${esc(item.size)} · ${esc(item.category)}</div>
        <div style="font-family:var(--font-mono);display:flex;gap:10px;">
          <strong>${fmtPrice(item.price)}</strong>
          <span>♥ ${item.favourites}</span>
          <span>${fmtAge(item.ageHours)}</span>
        </div>
      `;
      tooltip.hidden = false;
      const x = Math.min(rect.width - 265, Math.max(8, e.clientX - rect.left + 14));
      const y = Math.max(8, e.clientY - rect.top - 74);
      tooltip.style.left = `${x}px`;
      tooltip.style.top = `${y}px`;
    });
    dot.addEventListener("mouseleave", () => {
      tooltip.hidden = true;
    });
    dot.addEventListener("click", () => {
      openModal(item.id);
    });
  });
}

function renderGrid(shown, pareto) {
  const grid = document.getElementById("lookbookGrid");
  const empty = document.getElementById("emptyState");

  if (!shown.length) {
    grid.innerHTML = "";
    empty.hidden = false;
    return;
  }
  empty.hidden = true;

  grid.innerHTML = shown.map((item) => {
    const isPareto = pareto.set.has(item.id);
    const isSaved = state.savedIds.has(item.id);
    const valScore = ((item.favourites / item.price) * 100).toFixed(1);
    const imgSrc = item.thumbUrl || item.photoUrl || "";
    const fallbackSrc = item.photoUrl || "";

    return `
      <article class="deal-card ${state.highlightedId === item.id ? "is-highlighted" : ""}" data-card-id="${item.id}">
        <div class="card-media" data-open-id="${item.id}" style="background-color:${esc(item.dominantColor || "var(--bg-subtle)")}">
          <img
            src="${esc(imgSrc)}"
            data-fallback="${esc(fallbackSrc)}"
            alt="${esc(`${item.brand} ${item.title}`)}"
            loading="lazy"
            decoding="async"
            referrerpolicy="no-referrer"
          />
          <div class="media-top">
            <div class="badge-stack">
              <span class="fav-badge"><span class="heart-icon">♥</span> ${item.favourites}</span>
              ${isPareto ? `<span class="frontier-badge">★ Best Value</span>` : ""}
            </div>
            <div class="right-stack">
              <span class="size-badge">${esc(item.size)}</span>
              <button
                type="button"
                class="save-btn ${isSaved ? "is-saved" : ""}"
                data-save-id="${item.id}"
                aria-label="${isSaved ? "Remove from saved shortlist" : "Save to shortlist"}"
                title="${isSaved ? "Saved in shortlist" : "Save to shortlist"}"
              >${isSaved ? "♥" : "♡"}</button>
            </div>
          </div>
        </div>

        <div class="card-body">
          <div class="card-meta">
            <span class="card-brand">${esc(item.brand)}</span>
            <span class="card-age">${fmtAge(item.ageHours)}</span>
          </div>
          <h3 class="card-title">
            <a href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">${esc(item.title)}</a>
          </h3>
          <div class="card-footer">
            <div class="price-block">
              <span class="price-main">${fmtPrice(item.price)}</span>
              <span class="price-total">${fmtPrice(item.totalPrice)} w/ fee</span>
            </div>
            <div class="card-footer-right">
              <span class="value-score">${valScore} ♥/100 Kč</span>
              <a class="vinted-direct" href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">Vinted ↗</a>
            </div>
          </div>
        </div>
      </article>
    `;
  }).join("");

  grid.querySelectorAll("img").forEach((img) => {
    img.addEventListener("error", () => {
      const fb = img.dataset.fallback;
      if (fb && img.src !== fb) {
        img.src = fb;
      }
    });
  });

  grid.querySelectorAll("[data-open-id]").forEach((el) => {
    el.addEventListener("click", (e) => {
      if (e.target.closest("[data-save-id]")) return;
      openModal(Number(el.dataset.openId));
    });
  });

  grid.querySelectorAll("[data-save-id]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleSaved(Number(btn.dataset.saveId));
    });
  });
}

function updateModalSaveButton(id) {
  const btn = document.getElementById("modalSaveBtn");
  const saved = state.savedIds.has(id);
  btn.textContent = saved ? "♥ Saved in Shortlist" : "♡ Save to Shortlist";
  btn.classList.toggle("is-active", saved);
}

function openModal(id) {
  const item = state.items.find((x) => x.id === id);
  if (!item) return;
  state.modalItemId = id;

  const img = document.getElementById("modalImg");
  img.src = item.photoUrl || item.thumbUrl || "";
  img.alt = `${item.brand} ${item.title}`;

  document.getElementById("modalBrand").textContent = item.brand;
  document.getElementById("modalAge").textContent = `${fmtAge(item.ageHours)} · ${fmtPragueDate(item.uploadedAt)}`;
  document.getElementById("modalTitle").textContent = item.title;
  document.getElementById("modalPrice").textContent = fmtPrice(item.price);
  document.getElementById("modalTotalPrice").textContent = `${fmtPrice(item.totalPrice)} incl. Buyer Protection`;
  document.getElementById("modalFavs").textContent = `♥ ${item.favourites}`;
  document.getElementById("modalValue").textContent = `${((item.favourites / item.price) * 100).toFixed(1)} ♥ / 100 Kč`;
  document.getElementById("modalSize").textContent = item.size;
  document.getElementById("modalCat").textContent = item.category;
  document.getElementById("modalCond").textContent = item.condition;
  document.getElementById("modalSeller").textContent = item.seller ? `@${item.seller}` : "—";
  document.getElementById("modalVintedLink").href = item.url;
  updateModalSaveButton(id);

  document.getElementById("modalBackdrop").hidden = false;
  document.body.style.overflow = "hidden";
}

function closeModal() {
  state.modalItemId = null;
  document.getElementById("modalBackdrop").hidden = true;
  document.body.style.overflow = "";
}

function render() {
  document.querySelectorAll(".mode-tab").forEach((tab) => {
    const active = tab.dataset.mode === state.mode;
    tab.classList.toggle("is-active", active);
    tab.setAttribute("aria-selected", String(active));
  });

  const topNWrap = document.getElementById("topNWrap");
  const topNSelect = document.getElementById("topNSelect");
  topNWrap.classList.toggle("is-dim", state.mode !== "topfav_price");
  topNSelect.disabled = state.mode !== "topfav_price";

  const paretoBtn = document.getElementById("paretoToggleBtn");
  paretoBtn.classList.toggle("is-active", state.paretoOnly);
  paretoBtn.setAttribute("aria-pressed", String(state.paretoOnly));

  document.getElementById("savedCount").textContent = String(state.savedIds.size);

  renderChips();

  const { filtered, shown, pareto } = getFilteredAndRanked();

  const medPrice = shown.length
    ? [...shown].map((x) => x.price).sort((a, b) => a - b)[Math.floor(shown.length / 2)]
    : null;
  const minFavShown = shown.length ? Math.min(...shown.map((x) => x.favourites)) : null;

  const summary = document.getElementById("resultsSummary");
  if (shown.length) {
    const extra = state.mode === "topfav_price" && state.topN < filtered.length
      ? ` (top ${shown.length} by ♥ ≥ ${minFavShown}, sorted cheapest first)`
      : "";
    summary.innerHTML = `Showing <strong>${shown.length}</strong> of ${filtered.length} matching listings${extra} · Median <strong>${fmtPrice(medPrice)}</strong> · <strong>${pareto.points.length}</strong> Pareto steals`;
  } else {
    summary.textContent = "0 listings match current filters";
  }

  document.getElementById("resetFiltersBtn").hidden = !hasActiveFilters();

  renderScatter(filtered, shown, pareto);
  renderGrid(shown, pareto);
}

function resetFilters() {
  state.mode = "topfav_price";
  state.topN = 30;
  state.maxPrice = 99999;
  state.category = "All";
  state.size = "All";
  state.query = "";
  state.paretoOnly = false;
  document.getElementById("topNSelect").value = "30";
  document.getElementById("maxPriceSelect").value = "99999";
  document.getElementById("searchInput").value = "";
  render();
}

function bindEvents() {
  document.querySelectorAll(".mode-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      state.mode = tab.dataset.mode;
      render();
    });
  });

  document.getElementById("topNSelect").addEventListener("change", (e) => {
    state.topN = Number(e.target.value);
    render();
  });

  document.getElementById("maxPriceSelect").addEventListener("change", (e) => {
    state.maxPrice = Number(e.target.value);
    render();
  });

  document.getElementById("searchInput").addEventListener("input", (e) => {
    state.query = e.target.value;
    render();
  });

  document.getElementById("paretoToggleBtn").addEventListener("click", () => {
    state.paretoOnly = !state.paretoOnly;
    render();
  });

  document.getElementById("resetFiltersBtn").addEventListener("click", resetFilters);
  document.getElementById("emptyResetBtn").addEventListener("click", resetFilters);

  document.getElementById("themeToggleBtn").addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    applyTheme(next);
  });

  document.getElementById("chartToggleBtn").addEventListener("click", (e) => {
    state.chartOpen = !state.chartOpen;
    const panel = document.getElementById("frontierPanel");
    panel.classList.toggle("is-collapsed", !state.chartOpen);
    e.currentTarget.classList.toggle("is-active", state.chartOpen);
    e.currentTarget.setAttribute("aria-expanded", String(state.chartOpen));
    render();
  });

  document.getElementById("modalCloseBtn").addEventListener("click", closeModal);
  document.getElementById("modalBackdrop").addEventListener("click", (e) => {
    if (e.target.id === "modalBackdrop") closeModal();
  });
  document.getElementById("modalSaveBtn").addEventListener("click", () => {
    if (state.modalItemId != null) toggleSaved(state.modalItemId);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && state.modalItemId != null) closeModal();
  });
}

async function boot() {
  initTheme();
  bindEvents();

  try {
    const res = await fetch("data/deals.json", { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const payload = await res.json();
    state.payload = payload;
    state.items = Array.isArray(payload.items) ? payload.items : [];

    const scanned = payload.stats?.totalUniqueScanned?.toLocaleString("en-US") || state.items.length;
    document.getElementById("metaSummary").textContent =
      `Updated ${fmtPragueDate(payload.generatedAt)} CET · ${state.items.length} verified available items from ${scanned} scanned in Men's Clothing`;
    document.getElementById("footerStats").textContent =
      `Last refreshed ${fmtPragueDate(payload.generatedAt)} CET · Rolling ${payload.rollingDays || 7}-day window · Auto-updates daily via GitHub Actions.`;

    render();
  } catch (err) {
    document.getElementById("metaSummary").textContent = "Failed to load data/deals.json";
    document.getElementById("resultsSummary").textContent = `Error: ${err.message}`;
  }
}

boot();
