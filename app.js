/* Ranjumon. Plain JavaScript, no build step. */
(() => {
  "use strict";

  // ---------- helpers ----------
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const norm = (s) => String(s ?? "").trim().toLowerCase();
  const titleCase = (s) => String(s ?? "").trim().replace(/\s+/g, " ").replace(/\b\p{L}/gu, (c) => c.toUpperCase());
  const URL_RE = /https?:\/\/[^\s]+/i;
  const store = {
    get: (k, d) => { try { const v = localStorage.getItem("rj_" + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set: (k, v) => { try { localStorage.setItem("rj_" + k, JSON.stringify(v)); } catch {} },
  };
  let toastTimer;
  function toast(msg) {
    const t = $("toast");
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), 2200);
  }
  function show(viewId) {
    for (const v of ["view-setup", "view-login", "view-main"]) $(v).hidden = v !== viewId;
  }
  function openSheet(id) { const d = $(id); if (!d.open) d.showModal(); }
  function closeSheet(id) { const d = $(id); if (d.open) d.close(); }

  // ---------- config ----------
  const cfg = window.RANJUMON_CONFIG || {};
  if (!cfg.SUPABASE_URL || cfg.SUPABASE_URL.includes("YOUR-") || !cfg.SUPABASE_KEY || cfg.SUPABASE_KEY.includes("YOUR-")) {
    show("view-setup");
    return;
  }
  const sb = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  });

  // ---------- state ----------
  const state = {
    user: null,
    places: store.get("places", []),
    categories: store.get("categories", []),
    names: store.get("names", {}),          // email -> display name
    city: store.get("city", ""),            // "" = all cities
    category: "",                           // "" = all categories
    status: "want",
    search: "",
    editingId: null,
    detailId: null,
    formCat: null,
    formStatus: "want",
  };
  let channel = null;

  // ---------- auth ----------
  $("login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = e.submitter || e.target.querySelector("button");
    btn.disabled = true; $("login-error").hidden = true;
    const { error } = await sb.auth.signInWithPassword({
      email: $("login-email").value.trim(),
      password: $("login-password").value,
    });
    btn.disabled = false;
    if (error) {
      $("login-error").textContent = error.message === "Invalid login credentials" ? "Wrong email or password." : error.message;
      $("login-error").hidden = false;
    }
  });

  $("logout-btn").addEventListener("click", async () => {
    await sb.auth.signOut();
    localStorage.clear();
    location.reload();
  });

  sb.auth.onAuthStateChange((_event, session) => {
    const user = session?.user || null;
    if (user && (!state.user || state.user.id !== user.id)) {
      state.user = user;
      // Run outside the auth callback (Supabase recommends not awaiting inside it).
      setTimeout(startApp, 0);
    } else if (!user) {
      state.user = null;
      if (channel) { sb.removeChannel(channel); channel = null; }
      show("view-login");
    }
  });

  async function startApp() {
    show("view-main");
    render();
    const { data: allowed, error } = await sb.rpc("is_allowed");
    if (!error && allowed === false) {
      await sb.auth.signOut();
      $("login-error").textContent = "This email is not on the allowed list.";
      $("login-error").hidden = false;
      return;
    }
    await loadAll();
    subscribe();
    handleShareTarget();
  }

  // ---------- data ----------
  async function loadAll() {
    const [p, c, n] = await Promise.all([
      sb.from("places").select("*").order("created_at", { ascending: false }),
      sb.from("categories").select("*").order("sort").order("name"),
      sb.from("allowed_emails").select("email, display_name"),
    ]);
    if (p.error || c.error) {
      $("offline-note").hidden = false;
      render();
      return;
    }
    $("offline-note").hidden = true;
    state.places = p.data;
    state.categories = c.data;
    if (!n.error) state.names = Object.fromEntries(n.data.map((r) => [r.email, r.display_name]));
    store.set("places", state.places);
    store.set("categories", state.categories);
    store.set("names", state.names);
    if (state.category && !state.categories.some((x) => x.id === state.category)) state.category = "";
    render();
  }

  let reloadTimer;
  function scheduleReload() { clearTimeout(reloadTimer); reloadTimer = setTimeout(loadAll, 300); }

  function subscribe() {
    if (channel) sb.removeChannel(channel);
    channel = sb.channel("ranjumon")
      .on("postgres_changes", { event: "*", schema: "public", table: "places" }, scheduleReload)
      .on("postgres_changes", { event: "*", schema: "public", table: "categories" }, scheduleReload)
      .subscribe();
  }

  // Phones pause the live connection in the background. Refresh when we come back.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && state.user) loadAll();
  });
  window.addEventListener("online", () => state.user && loadAll());

  // ---------- derived ----------
  const catById = (id) => state.categories.find((c) => c.id === id);
  const catEmoji = (id) => catById(id)?.emoji || "📍";
  const nameOf = (email) => state.names[email] || (email ? email.split("@")[0] : "?");

  function cities() {
    const map = new Map();
    for (const p of state.places) {
      const k = norm(p.city);
      if (!k) continue;
      const e = map.get(k) || { name: p.city.trim(), count: 0 };
      e.count++; map.set(k, e);
    }
    return [...map.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }

  function inCity(p) { return !state.city || norm(p.city) === norm(state.city); }

  function visiblePlaces() {
    const q = norm(state.search);
    if (q) {
      // Search looks across every category and both lists, inside the chosen city.
      return state.places.filter((p) => inCity(p) &&
        [p.name, p.area, p.note, p.city, catById(p.category_id)?.name].some((f) => norm(f).includes(q)));
    }
    return state.places.filter((p) =>
      inCity(p) && p.status === state.status && (!state.category || p.category_id === state.category));
  }

  // ---------- render ----------
  function render() {
    $("city-label").textContent = state.city || "All cities";
    renderChips();
    renderList();
  }

  function renderChips() {
    const base = state.places.filter((p) => inCity(p) && p.status === state.status);
    const count = (id) => base.filter((p) => p.category_id === id).length;
    const chips = [`<button class="chip ${state.category ? "" : "active"}" data-cat="">All <span class="n">${base.length}</span></button>`];
    for (const c of state.categories) {
      const n = count(c.id);
      chips.push(`<button class="chip ${state.category === c.id ? "active" : ""}" data-cat="${c.id}">${esc(c.emoji)} ${esc(c.name)}${n ? ` <span class="n">${n}</span>` : ""}</button>`);
    }
    chips.push(`<button class="chip" data-cat="__add" aria-label="Add category">＋</button>`);
    $("cat-chips").innerHTML = chips.join("");

    const cityPlaces = state.places.filter(inCity).filter((p) => !state.category || p.category_id === state.category);
    $("count-want").textContent = cityPlaces.filter((p) => p.status === "want").length || "";
    $("count-been").textContent = cityPlaces.filter((p) => p.status === "been").length || "";
    for (const b of $("status-tabs").children) b.classList.toggle("active", b.dataset.status === state.status);
    $("status-tabs").style.opacity = state.search ? ".4" : "";
    $("cat-chips").style.opacity = state.search ? ".4" : "";
  }

  function mapsHref(p) {
    if (p.maps_url) return p.maps_url;
    const q = [p.name, p.area, p.city].filter(Boolean).join(", ");
    return "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(q);
  }

  function renderList() {
    const items = visiblePlaces();
    const searching = !!state.search;
    $("list").innerHTML = items.map((p) => {
      const sub = [p.area, state.city ? "" : p.city].filter(Boolean).join(" · ") || (p.note || "");
      const badge = searching && p.status === "been" ? `<span class="badge">Been</span>` : "";
      const who = nameOf(p.added_by_email).slice(0, 1).toUpperCase();
      return `<li class="item" data-id="${p.id}">
        <div class="emoji">${esc(catEmoji(p.category_id))}</div>
        <div class="body"><div class="name">${esc(p.name)}${badge}</div>${sub ? `<div class="sub">${esc(sub)}</div>` : ""}</div>
        <div class="who" title="Added by ${esc(nameOf(p.added_by_email))}">${esc(who)}</div>
        <a class="go" href="${esc(mapsHref(p))}" target="_blank" rel="noopener" aria-label="Open in Maps">🧭</a>
      </li>`;
    }).join("");

    const empty = $("empty");
    if (items.length) { empty.hidden = true; return; }
    empty.hidden = false;
    if (searching) empty.innerHTML = `<b>🔎</b>Nothing matches “${esc(state.search)}”.`;
    else if (!state.places.length) empty.innerHTML = `<b>🗺️</b>No places yet.<br>Tap ＋ to add your first one.`;
    else if (state.status === "been") empty.innerHTML = `<b>✨</b>Nothing marked as been yet.`;
    else empty.innerHTML = `<b>📍</b>Nothing here yet.<br>Tap ＋ to add one.`;
  }

  // ---------- main screen events ----------
  $("search").addEventListener("input", (e) => { state.search = e.target.value; render(); });

  $("cat-chips").addEventListener("click", (e) => {
    const b = e.target.closest(".chip"); if (!b) return;
    if (b.dataset.cat === "__add") { openMenu(); setTimeout(() => $("cat-name").focus(), 50); return; }
    state.category = b.dataset.cat;
    if (state.search) { state.search = ""; $("search").value = ""; }
    render();
  });

  $("status-tabs").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    state.status = b.dataset.status;
    if (state.search) { state.search = ""; $("search").value = ""; }
    render();
  });

  $("list").addEventListener("click", (e) => {
    if (e.target.closest(".go")) return; // let the Maps link open
    const li = e.target.closest(".item"); if (li) openDetail(li.dataset.id);
  });

  // Close buttons and tap-outside for every sheet
  document.querySelectorAll("dialog.sheet").forEach((d) => {
    d.addEventListener("click", (e) => {
      if (e.target === d || e.target.closest("[data-close]")) d.close();
    });
  });

  // ---------- city picker ----------
  $("city-btn").addEventListener("click", () => {
    const list = cities();
    const total = state.places.length;
    const rows = [`<li data-city="" class="${state.city ? "" : "active"}">All cities <span class="n">${total}</span></li>`]
      .concat(list.map((c) => `<li data-city="${esc(c.name)}" class="${norm(state.city) === norm(c.name) ? "active" : ""}">${esc(c.name)} <span class="n">${c.count}</span></li>`));
    $("city-options").innerHTML = rows.join("");
    openSheet("sheet-city");
  });
  $("city-options").addEventListener("click", (e) => {
    const li = e.target.closest("li"); if (!li) return;
    state.city = li.dataset.city; store.set("city", state.city);
    closeSheet("sheet-city"); render();
  });

  // ---------- add / edit ----------
  function renderFormCats() {
    $("f-cats").innerHTML = state.categories.map((c) =>
      `<button type="button" class="chip ${state.formCat === c.id ? "active" : ""}" data-cat="${c.id}">${esc(c.emoji)} ${esc(c.name)}</button>`).join("");
  }
  function setFormStatus(s) {
    state.formStatus = s;
    for (const b of $("f-status").children) b.classList.toggle("active", b.dataset.status === s);
  }
  function showMore(on) { $("more-fields").hidden = !on; $("more-toggle").hidden = on; }

  function openPlaceForm(place, prefill) {
    state.editingId = place?.id || null;
    $("place-title").textContent = place ? "Edit place" : "Add place";
    $("place-error").hidden = true;
    const p = place || {};
    $("f-name").value = p.name || prefill?.name || "";
    $("f-city").value = p.city || state.city || store.get("lastCity", "") || "";
    $("f-maps").value = p.maps_url || prefill?.maps || "";
    $("f-area").value = p.area || "";
    $("f-note").value = p.note || "";
    state.formCat = place ? p.category_id : (state.category || store.get("lastCat", null) || state.categories[0]?.id || null);
    if (state.formCat && !catById(state.formCat)) state.formCat = state.categories[0]?.id || null;
    setFormStatus(place ? p.status : (state.search ? "want" : state.status));
    showMore(!!(p.maps_url || p.area || p.note || prefill?.maps));
    $("city-list").innerHTML = cities().map((c) => `<option value="${esc(c.name)}">`).join("");
    renderFormCats();
    openSheet("sheet-place");
    if (!place) $("f-name").focus();
  }

  $("add-btn").addEventListener("click", () => openPlaceForm(null));
  $("more-toggle").addEventListener("click", () => showMore(true));
  $("f-cats").addEventListener("click", (e) => {
    const b = e.target.closest(".chip"); if (!b) return;
    state.formCat = b.dataset.cat; renderFormCats();
  });
  $("f-status").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (b) setFormStatus(b.dataset.status);
  });

  // Paste a Google Maps share ("Toit Brewpub https://maps.app.goo.gl/...") into the
  // name box and it splits itself into name + link.
  $("f-name").addEventListener("input", (e) => {
    const parsed = splitShare(e.target.value);
    if (!parsed.maps) return;
    $("f-maps").value = parsed.maps;
    e.target.value = parsed.name;
    showMore(true);
  });

  function splitShare(text) {
    const s = String(text || "");
    const m = s.match(URL_RE);
    if (!m) return { name: s.trim(), maps: "" };
    const name = s.replace(m[0], " ").split("\n").map((l) => l.trim()).filter(Boolean)[0] || "";
    return { name: name.replace(/\s+/g, " ").replace(/[-–|·:,\s]+$/, "").slice(0, 120), maps: m[0] };
  }

  $("place-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = $("f-name").value.trim().replace(/\s+/g, " ");
    const city = titleCase($("f-city").value);
    let maps = $("f-maps").value.trim();
    if (maps && !/^https?:\/\//i.test(maps)) maps = "https://" + maps;
    if (!name || !city) return;
    // Reuse the existing spelling of a city so "bangalore" and "Bangalore" stay one city.
    const known = cities().find((c) => norm(c.name) === norm(city));
    const row = {
      name: name.slice(0, 120),
      city: known ? known.name : city,
      area: $("f-area").value.trim() || null,
      category_id: state.formCat || null,
      maps_url: maps || null,
      note: $("f-note").value.trim() || null,
      status: state.formStatus,
    };
    const btn = $("place-save"); btn.disabled = true;
    const res = state.editingId
      ? await sb.from("places").update(row).eq("id", state.editingId).select().single()
      : await sb.from("places").insert(row).select().single();
    btn.disabled = false;
    if (res.error) {
      $("place-error").textContent = navigator.onLine ? "Could not save: " + res.error.message : "No connection. Try again when you're online.";
      $("place-error").hidden = false;
      return;
    }
    // Update the screen right away; the live update will confirm it.
    const i = state.places.findIndex((p) => p.id === res.data.id);
    if (i >= 0) state.places[i] = res.data; else state.places.unshift(res.data);
    store.set("places", state.places);
    store.set("lastCity", row.city);
    if (row.category_id) store.set("lastCat", row.category_id);
    closeSheet("sheet-place");
    toast(state.editingId ? "Saved" : `Added ${row.name}`);
    render();
  });

  // ---------- details ----------
  function openDetail(id) {
    const p = state.places.find((x) => x.id === id); if (!p) return;
    state.detailId = id;
    const cat = catById(p.category_id);
    $("d-name").textContent = `${cat?.emoji || "📍"} ${p.name}`;
    $("d-meta").textContent = [cat?.name, p.area, p.city].filter(Boolean).join(" · ");
    $("d-note").textContent = p.note || "";
    const when = new Date(p.created_at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
    $("d-added").textContent = `Added by ${nameOf(p.added_by_email)} on ${when}`;
    $("d-maps").href = mapsHref(p);
    $("d-maps").textContent = p.maps_url ? "Open in Google Maps" : "Search in Google Maps";
    $("d-toggle").textContent = p.status === "want" ? "✓ Mark as been there" : "↩ Move back to want to go";
    resetDelete();
    openSheet("sheet-detail");
  }

  $("d-toggle").addEventListener("click", async () => {
    const p = state.places.find((x) => x.id === state.detailId); if (!p) return;
    const status = p.status === "want" ? "been" : "want";
    const { error } = await sb.from("places").update({ status }).eq("id", p.id);
    if (error) return toast("Could not update. Check your connection.");
    p.status = status; store.set("places", state.places);
    closeSheet("sheet-detail");
    toast(status === "been" ? `Moved to Been there` : `Moved to Want to go`);
    render();
  });

  $("d-edit").addEventListener("click", () => {
    const p = state.places.find((x) => x.id === state.detailId);
    closeSheet("sheet-detail");
    if (p) openPlaceForm(p);
  });

  let deleteArmed = false;
  function resetDelete() { deleteArmed = false; $("d-delete").textContent = "Delete"; }
  $("d-delete").addEventListener("click", async () => {
    if (!deleteArmed) { deleteArmed = true; $("d-delete").textContent = "Tap again to delete"; return; }
    const id = state.detailId;
    const { error } = await sb.from("places").delete().eq("id", id);
    if (error) return toast("Could not delete. Check your connection.");
    state.places = state.places.filter((p) => p.id !== id);
    store.set("places", state.places);
    closeSheet("sheet-detail"); toast("Deleted"); render();
  });

  // ---------- categories + menu ----------
  function openMenu() {
    renderCatManage();
    $("cat-error").hidden = true;
    $("me-label").textContent = state.user ? `Logged in as ${nameOf(state.user.email?.toLowerCase())} (${state.user.email})` : "";
    openSheet("sheet-menu");
  }
  function renderCatManage() {
    $("cat-manage").innerHTML = state.categories.map((c) => {
      const n = state.places.filter((p) => p.category_id === c.id).length;
      return `<li><span>${esc(c.emoji)} ${esc(c.name)} <span class="n">${n || ""}</span></span>
        ${n ? "" : `<button class="x" data-del="${c.id}" aria-label="Delete ${esc(c.name)}">✕</button>`}</li>`;
    }).join("");
  }
  $("menu-btn").addEventListener("click", openMenu);

  $("cat-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = titleCase($("cat-name").value);
    if (!name) return;
    if (state.categories.some((c) => norm(c.name) === norm(name))) {
      $("cat-error").textContent = "You already have that one."; $("cat-error").hidden = false; return;
    }
    const emoji = $("cat-emoji").value.trim() || "📍";
    const sort = Math.max(0, ...state.categories.map((c) => c.sort || 0)) + 1;
    const { data, error } = await sb.from("categories").insert({ name, emoji, sort }).select().single();
    if (error) { $("cat-error").textContent = "Could not add: " + error.message; $("cat-error").hidden = false; return; }
    state.categories.push(data); store.set("categories", state.categories);
    $("cat-name").value = ""; $("cat-emoji").value = ""; $("cat-error").hidden = true;
    renderCatManage(); render(); toast(`Added ${name}`);
  });

  // Only empty categories show a delete button, so no place loses its category by accident.
  $("cat-manage").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-del]"); if (!b) return;
    const { error } = await sb.from("categories").delete().eq("id", b.dataset.del);
    if (error) return toast("Could not delete.");
    state.categories = state.categories.filter((c) => c.id !== b.dataset.del);
    if (state.category === b.dataset.del) state.category = "";
    store.set("categories", state.categories);
    renderCatManage(); render();
  });

  // ---------- share from Google Maps (Android, installed app) ----------
  function handleShareTarget() {
    const q = new URLSearchParams(location.search);
    if (!q.has("share_text") && !q.has("share_url") && !q.has("share_title")) return;
    const text = [q.get("share_title"), q.get("share_text"), q.get("share_url")].filter(Boolean).join("\n");
    history.replaceState(null, "", location.pathname);
    const parsed = splitShare(text);
    openPlaceForm(null, parsed);
  }

  // ---------- offline shell ----------
  if ("serviceWorker" in navigator && location.protocol === "https:") {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
})();
