/*
 * ActuSUP — fil plein écran du téléphone (style Reels / TikTok), présentation uniquement.
 *
 * Sur un écran de téléphone (≤ 600 px de large), les mêmes articles et le même baromètre que le
 * site classique sont présentés un par écran, avec défilement vertical « snap », en surimpression
 * média (fond dégradé ou image, titre en surimpression). Aucune donnée ni fonction n'est
 * dupliquée : le filtrage, le tri, la recherche, l'affichage progressif, l'actualisation et le
 * calcul de l'angle « Pourquoi c’est important en communication » viennent de window.ActuSUP
 * (app.js). Le site classique reste intact en dessous (« Liste classique » le réactive) et sur
 * tablette / ordinateur ce script ne crée aucun élément.
 */
(function () {
  "use strict";

  const app = window.ActuSUP;
  if (!app || !window.matchMedia) return;

  const phone = window.matchMedia("(max-width: 600px)");
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const root = document.documentElement;
  const PREF_KEY = "actusup.view";

  const dom = {
    statusMessage: document.querySelector("#status-message"),
    updateLabel: document.querySelector("#update-label"),
    resultCount: document.querySelector("#result-count"),
    sortSelect: document.querySelector("#sort-select"),
    categoryChips: () => Array.from(document.querySelectorAll("#category-list .category-chip")),
    skipLink: document.querySelector(".skip-link")
  };

  let ui = null;              // éléments du fil, créés à l'activation
  let tab = "fil";            // « fil » (articles filtrés) ou « mois » (baromètre)
  let observer = null;
  let statusObserver = null;
  let renderedIds = [];       // identifiants des articles affichés dans l'onglet « fil »
  let currentScreen = null;
  let autoLoading = false;
  let syncTimer = 0;
  let sheetReturnFocus = null;
  let returnButton = null;

  // ------------------------------------------------------------------ utilitaires

  function readPref() {
    try { return window.localStorage.getItem(PREF_KEY); } catch (error) { return null; }
  }
  function writePref(value) {
    try { window.localStorage.setItem(PREF_KEY, value); } catch (error) { /* stockage indisponible : le choix vaut pour cette visite */ }
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function icon(markup, className) {
    // Gabarits SVG statiques du fichier : aucune donnée externe n'y est insérée.
    const holder = el("span", className || "reel-svg");
    holder.setAttribute("aria-hidden", "true");
    holder.innerHTML = markup;
    return holder;
  }

  const ICONS = {
    search: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/></svg>',
    filters: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2.2"/><circle cx="8" cy="17" r="2.2"/></svg>',
    up: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m6 15 6-6 6 6"/></svg>',
    down: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>',
    star: '<svg viewBox="0 0 100 100" width="100%" height="100%" fill="none" stroke="currentColor" stroke-width="6" stroke-linecap="round"><path d="M50 4v92M4 50h92M18 18l64 64M82 18 18 82"/></svg>',
    close: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="m6 6 12 12M18 6 6 18"/></svg>'
  };

  function hashOf(value) {
    let hash = 0;
    const text = String(value);
    for (let index = 0; index < text.length; index += 1) hash = (hash * 31 + text.charCodeAt(index)) | 0;
    return Math.abs(hash);
  }

  function safeHttpUrl(value, httpsOnly) {
    if (typeof value !== "string") return "";
    const pattern = httpsOnly ? /^https:\/\//i : /^https?:\/\//i;
    return pattern.test(value.trim()) ? value.trim() : "";
  }

  function formatWhen(value) {
    const time = Date.parse(value || "");
    if (!Number.isFinite(time)) return app.formatDate(value);
    const diff = Date.now() - time;
    if (diff >= 0 && diff < 36 * 3600000) {
      if (diff < 3600000) return `il y a ${Math.max(1, Math.round(diff / 60000))} min`;
      return `il y a ${Math.round(diff / 3600000)} h`;
    }
    return app.formatDate(value);
  }

  function setInert(nodes, on) {
    nodes.forEach(node => {
      if (!node) return;
      if ("inert" in node) node.inert = on;
      if (on) node.setAttribute("aria-hidden", "true"); else node.removeAttribute("aria-hidden");
    });
  }

  function scrollBehavior() {
    return reducedMotion.matches ? "auto" : "smooth";
  }

  function cloneStatic(selector, className) {
    // Copie d'un bloc statique de la page (hero, méthode, pied de page) : texte maître unique.
    const source = document.querySelector(selector);
    if (!source) return null;
    const copy = source.cloneNode(true);
    copy.removeAttribute("id");
    copy.querySelectorAll("[id]").forEach(node => node.removeAttribute("id"));
    if (className) copy.className = className;
    return copy;
  }

  // ------------------------------------------------------------------ structure

  function buildShell() {
    const shell = el("div", "reel-app");
    shell.id = "reel-app";

    const top = el("header", "reel-top");
    const brand = el("button", "reel-brand");
    brand.type = "button";
    brand.setAttribute("aria-label", "ActuSUP — revenir au début du fil");
    const mark = document.createElement("img");
    mark.src = "assets/actusup.svg";
    mark.alt = "";
    mark.width = 32;
    mark.height = 32;
    brand.append(mark);

    const tabs = el("div", "reel-tabs");
    tabs.setAttribute("role", "group");
    tabs.setAttribute("aria-label", "Choix du fil");
    [["fil", "Le fil"], ["mois", "Le mois"]].forEach(([key, label]) => {
      const button = el("button", "reel-tab", label);
      button.type = "button";
      button.dataset.tab = key;
      button.setAttribute("aria-pressed", String(key === tab));
      tabs.append(button);
    });

    const tools = el("div", "reel-tools");
    const searchButton = el("button", "reel-icon");
    searchButton.type = "button";
    searchButton.dataset.act = "search";
    searchButton.setAttribute("aria-label", "Rechercher dans les articles");
    searchButton.setAttribute("aria-haspopup", "dialog");
    searchButton.append(icon(ICONS.search));
    const filterButton = el("button", "reel-icon");
    filterButton.type = "button";
    filterButton.dataset.act = "filters";
    filterButton.setAttribute("aria-label", "Filtres, tri et options");
    filterButton.setAttribute("aria-haspopup", "dialog");
    const badge = el("i", "reel-badge");
    badge.hidden = true;
    filterButton.append(icon(ICONS.filters), badge);
    tools.append(searchButton, filterButton);
    top.append(brand, tabs, tools);

    const progress = el("div", "reel-progress");
    progress.setAttribute("aria-hidden", "true");
    const bar = el("span");
    progress.append(bar);

    const sub = el("div", "reel-sub");
    const context = el("p", "reel-context");
    const pager = el("div", "reel-pager");
    const prev = el("button", "reel-nav");
    prev.type = "button";
    prev.dataset.nav = "prev";
    prev.setAttribute("aria-label", "Article précédent");
    prev.append(icon(ICONS.up));
    const count = el("span", "reel-count");
    count.setAttribute("aria-hidden", "true");
    const next = el("button", "reel-nav");
    next.type = "button";
    next.dataset.nav = "next";
    next.setAttribute("aria-label", "Article suivant");
    next.append(icon(ICONS.down));
    pager.append(prev, count, next);
    sub.append(context, pager);

    const status = el("button", "reel-status");
    status.type = "button";
    status.hidden = true;
    status.setAttribute("aria-expanded", "false");

    const reel = el("div", "reel");
    reel.id = "reel";
    reel.tabIndex = 0;
    reel.setAttribute("role", "region");
    reel.setAttribute("aria-label", "Fil d’actualité en plein écran. Flèches haut et bas pour changer d’article.");

    const live = el("p", "reel-sr");
    live.setAttribute("role", "status");

    shell.append(reel, top, progress, sub, status, live, buildSheet());
    return { shell, top, brand, tabs, searchButton, filterButton, badge, bar, context, pager, count, prev, next, status, reel, live };
  }

  function buildSheet() {
    const sheet = el("div", "reel-sheet");
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("aria-modal", "true");
    sheet.setAttribute("aria-labelledby", "reel-sheet-title");
    const backdrop = el("div", "reel-sheet-backdrop");
    backdrop.dataset.close = "1";
    const panel = el("div", "reel-sheet-panel");
    panel.tabIndex = -1;
    const grip = el("div", "reel-sheet-grip");
    grip.setAttribute("aria-hidden", "true");
    const head = el("div", "reel-sheet-head");
    const title = el("h2", "", "Filtrer le fil");
    title.id = "reel-sheet-title";
    const close = el("button", "reel-sheet-close");
    close.type = "button";
    close.dataset.close = "1";
    close.setAttribute("aria-label", "Fermer les filtres");
    close.append(icon(ICONS.close));
    head.append(title, close);

    const searchLabel = el("label", "reel-search");
    const glass = el("span", "", "⌕");
    glass.setAttribute("aria-hidden", "true");
    const input = document.createElement("input");
    input.type = "search";
    input.placeholder = "Rechercher un sujet, un média…";
    input.setAttribute("aria-label", "Rechercher un sujet ou un média");
    input.autocomplete = "off";
    input.enterKeyHint = "search";
    searchLabel.append(glass, input);

    const sortRow = el("div", "reel-sort");
    const sortLabel = el("label", "", "Trier");
    sortLabel.htmlFor = "reel-sort-select";
    const select = document.createElement("select");
    select.id = "reel-sort-select";
    Array.from(dom.sortSelect ? dom.sortSelect.options : []).forEach(option => {
      select.append(new Option(option.textContent, option.value));
    });
    sortRow.append(sortLabel, select);

    const chipsTitle = el("p", "reel-sheet-label", "Catégories");
    const chips = el("div", "reel-chips");
    chips.setAttribute("role", "group");
    chips.setAttribute("aria-label", "Filtrer par catégorie");
    dom.categoryChips().forEach(source => {
      const category = source.dataset.category;
      const label = source.dataset.categoryLabel || source.textContent.replace(/\s+\d+$/, "").trim();
      const chip = el("button", "category-chip", label);
      chip.type = "button";
      chip.dataset.category = category;
      chip.dataset.categoryLabel = label;
      chip.setAttribute("aria-pressed", "false");
      chips.append(chip);
    });

    const actions = el("div", "reel-sheet-actions");
    const refresh = el("button", "reel-action", "↻ Actualiser");
    refresh.type = "button";
    refresh.dataset.act = "refresh";
    const reset = el("button", "reel-action reel-action-quiet", "Réinitialiser les filtres");
    reset.type = "button";
    reset.dataset.act = "reset";
    actions.append(refresh, reset);

    const info = el("p", "reel-sheet-info");
    info.setAttribute("role", "status");
    const infoCount = el("span", "reel-info-count");
    const infoUpdate = el("span", "reel-info-update");
    info.append(infoCount, infoUpdate);

    const viewTitle = el("p", "reel-sheet-label", "Affichage");
    const view = el("div", "reel-view");
    view.setAttribute("role", "group");
    view.setAttribute("aria-label", "Mode d’affichage");
    [["reel", "Fil plein écran"], ["list", "Liste classique"]].forEach(([key, label]) => {
      const button = el("button", "reel-view-button", label);
      button.type = "button";
      button.dataset.view = key;
      button.setAttribute("aria-pressed", String(key === "reel"));
      view.append(button);
    });

    panel.append(grip, head, searchLabel, sortRow, chipsTitle, chips, actions, info, viewTitle, view);
    sheet.append(backdrop, panel);
    sheet.refs = { backdrop, panel, input, select, chips, info, infoCount, infoUpdate, refresh };
    return sheet;
  }

  // ------------------------------------------------------------------ écrans

  function decorate(screen, seed, category) {
    const hash = hashOf(seed);
    screen.dataset.category = category;
    screen.style.setProperty("--ang", `${135 + (hash % 90)}deg`);
    screen.style.setProperty("--px", `${15 + (hash % 70)}%`);
    screen.style.setProperty("--py", `${4 + ((hash >> 3) % 28)}%`);
    screen.style.setProperty("--rot", `${(hash % 60) - 30}deg`);
    const bg = el("div", "reel-bg");
    bg.setAttribute("aria-hidden", "true");
    bg.append(el("i", "reel-orbit"), el("i", "reel-orbit reel-orbit-two"), icon(ICONS.star, "reel-mark"));
    const shade = el("div", "reel-shade");
    shade.setAttribute("aria-hidden", "true");
    screen.append(bg, shade);
    return bg;
  }

  function buildArticleScreen(item, position, total, rank) {
    const category = app.safeText(item.category, "Actualité");
    const screen = el("article", "reel-screen");
    screen.dataset.kind = "article";
    screen.dataset.id = String(item.id || "");
    screen.dataset.position = String(position);
    const titleId = `reel-title-${tab}-${position}`;
    screen.setAttribute("aria-labelledby", titleId);
    if (rank) screen.classList.add("is-ranked");
    const bg = decorate(screen, item.id || item.title || position, category);

    const image = safeHttpUrl(item.image, true);
    if (image) {
      const picture = document.createElement("img");
      picture.alt = "";
      picture.loading = "lazy";
      picture.decoding = "async";
      picture.referrerPolicy = "no-referrer";
      picture.src = image;
      picture.addEventListener("error", () => { picture.remove(); screen.classList.remove("has-image"); });
      picture.addEventListener("load", () => screen.classList.add("has-image"));
      bg.prepend(picture);
    }

    const content = el("div", "reel-content");
    const kicker = el("div", "reel-kicker");
    if (rank) kicker.append(el("span", "reel-rank", `N° ${rank}`));
    const tag = el("span", "category-tag", category);
    tag.dataset.category = category;
    const time = el("time", "reel-date", formatWhen(item.published_at));
    if (item.published_at) time.dateTime = item.published_at;
    kicker.append(tag, time);

    const title = el("h2", "reel-title");
    title.id = titleId;
    const count = el("span", "reel-sr", `${position + 1} sur ${total}. `);
    title.append(count, document.createTextNode(app.safeText(item.title, "Actualité")));
    if (String(item.title || "").length > 120) screen.classList.add("is-long");

    const summary = el("p", "reel-summary", app.safeText(item.summary, "Ouvrez l’article source pour consulter les détails."));

    const meta = el("p", "reel-meta");
    meta.append(el("strong", "", app.safeText(item.source, "Média source")));
    if (rank) meta.append(document.createTextNode(` · ${app.describeCoverage(item)}`));
    else if (Number(item.coverage_count) > 1) meta.append(document.createTextNode(` · ${Number(item.coverage_count)} médias`));

    const actions = el("div", "reel-actions");
    const url = safeHttpUrl(item.url);
    if (url) {
      const read = el("a", "reel-read");
      read.href = url;
      read.target = "_blank";
      read.rel = "noopener noreferrer";
      read.append(document.createTextNode("Lire la source "), el("span", "", "↗"));
      read.setAttribute("aria-label", `Lire la source : ${app.safeText(item.title, "article")}`);
      actions.append(read);
    } else {
      actions.append(el("span", "reel-read reel-read-off", "Source indisponible"));
    }
    const why = el("button", "reel-why");
    why.type = "button";
    why.setAttribute("aria-expanded", "false");
    why.append(el("span", "", "✳"), document.createTextNode(" Pourquoi c’est important"));
    why.dataset.act = "angle";
    actions.append(why);

    content.append(kicker, title, summary, meta, actions);
    const scrim = el("div", "reel-scrim");
    scrim.dataset.act = "angle-close";
    screen.append(content, scrim);
    screen._item = item;
    return screen;
  }

  function ensureAngle(screen) {
    let panel = screen.querySelector(".reel-angle");
    if (panel) return panel;
    const item = screen._item || {};
    panel = el("section", "reel-angle");
    panel.id = `reel-angle-${tab}-${screen.dataset.position}`;
    panel.tabIndex = -1;
    panel.setAttribute("aria-label", "Pourquoi c’est important en communication");
    const head = el("div", "reel-angle-head");
    head.append(el("span", "reel-angle-star", "✳"), el("strong", "", "Pourquoi c’est important en communication"));
    const close = el("button", "reel-angle-close");
    close.type = "button";
    close.dataset.act = "angle-close";
    close.setAttribute("aria-label", "Fermer l’analyse");
    close.append(icon(ICONS.close));
    head.append(close);
    const about = el("p", "reel-angle-about", app.safeText(item.title, "Actualité"));
    panel.append(head, about, app.createCommunicationPointList(item));
    screen.append(panel);
    const toggle = screen.querySelector(".reel-why");
    if (toggle) toggle.setAttribute("aria-controls", panel.id);
    return panel;
  }

  function openAngle(screen) {
    if (!screen || screen.dataset.kind !== "article") return;
    const panel = ensureAngle(screen);
    closeAllAngles(screen);
    screen.classList.add("is-angle-open");
    ui.reel.classList.add("is-locked");
    const toggle = screen.querySelector(".reel-why");
    if (toggle) toggle.setAttribute("aria-expanded", "true");
    panel.scrollTop = 0;
    panel.focus({ preventScroll: true });
  }

  function closeAngle(screen, restoreFocus) {
    if (!screen || !screen.classList.contains("is-angle-open")) return;
    screen.classList.remove("is-angle-open");
    const toggle = screen.querySelector(".reel-why");
    if (toggle) {
      toggle.setAttribute("aria-expanded", "false");
      if (restoreFocus) toggle.focus({ preventScroll: true });
    }
    if (!ui.reel.querySelector(".is-angle-open")) ui.reel.classList.remove("is-locked");
  }

  function closeAllAngles(except) {
    ui.reel.querySelectorAll(".is-angle-open").forEach(screen => { if (screen !== except) closeAngle(screen, false); });
  }

  function buildIntro(kind) {
    const screen = el("section", "reel-screen reel-intro");
    screen.dataset.kind = "intro";
    screen.dataset.category = "intro";
    screen.setAttribute("aria-label", kind === "mois" ? "Le baromètre du mois" : "Présentation d’ActuSUP");
    const bg = decorate(screen, kind, "intro");
    bg.classList.add("reel-bg-intro");
    const content = el("div", "reel-content");
    const state = app.getState();
    if (kind === "mois") {
      const featured = app.getFeatured();
      const eyebrow = cloneStatic(".top-stories-eyebrow", "reel-eyebrow");
      const title = cloneStatic("#top-stories-title", "reel-hero-title");
      const intro = cloneStatic(".top-stories-intro", "reel-lead");
      const dates = el("p", "reel-meta");
      const range = `Du ${app.formatShortDate ? app.formatShortDate(featured.windowStart) : ""}`;
      dates.textContent = featured.windowStart ? `${range} au ${shortDate(featured.windowEnd)}` : "";
      const meta = el("p", "reel-meta", featured.meta);
      content.append(...[eyebrow, title, intro, dates, meta].filter(Boolean));
    } else {
      const eyebrow = cloneStatic(".hero .eyebrow", "reel-eyebrow");
      const title = cloneStatic(".hero h1", "reel-hero-title");
      const lead = cloneStatic(".hero-description", "reel-lead");
      const note = cloneStatic(".hero-note", "reel-note");
      const count = el("p", "reel-meta", dom.resultCount ? dom.resultCount.textContent : "");
      const updated = el("p", "reel-meta reel-meta-soft", dom.updateLabel ? dom.updateLabel.textContent : "");
      content.append(...[eyebrow, title, lead, note, count, updated].filter(Boolean));
      screen.classList.toggle("is-loading", state.total === 0);
    }
    const hint = el("p", "reel-hint");
    hint.setAttribute("aria-hidden", "true");
    hint.append(icon(ICONS.up, "reel-hint-chevron"), document.createTextNode(" Glisser vers le haut"));
    content.append(hint);
    screen.append(content);
    return screen;
  }

  function shortDate(value) {
    const date = new Date(value || "");
    if (Number.isNaN(date.getTime())) return "—";
    return new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", timeZone: "Europe/Paris" }).format(date);
  }

  function buildMessage(titleText, bodyText, actionLabel, onAction) {
    const screen = el("section", "reel-screen reel-message");
    screen.dataset.kind = "message";
    screen.dataset.category = "intro";
    decorate(screen, titleText, "intro");
    const content = el("div", "reel-content");
    content.append(el("h2", "reel-hero-title", titleText));
    if (bodyText) content.append(el("p", "reel-lead", bodyText));
    if (actionLabel) {
      const button = el("button", "reel-read", actionLabel);
      button.type = "button";
      button.addEventListener("click", onAction);
      content.append(button);
    }
    screen.append(content);
    return screen;
  }

  function buildEnd(kind, hasMore) {
    const screen = el("section", "reel-screen reel-end");
    screen.dataset.kind = "end";
    screen.dataset.category = "intro";
    screen.setAttribute("aria-label", "Méthode et informations");
    decorate(screen, `end-${kind}`, "intro");
    const content = el("div", "reel-content");
    if (hasMore) {
      const more = el("button", "reel-read", "Afficher plus d’articles ↓");
      more.type = "button";
      more.addEventListener("click", () => app.showMore());
      content.append(more);
    }
    if (kind === "mois") {
      const method = cloneStatic(".top-stories-method", "reel-lead reel-method");
      if (method) content.append(el("p", "reel-eyebrow", "MÉTHODE"), method);
    } else {
      const method = document.querySelector(".method-section");
      if (method) {
        content.append(el("p", "reel-eyebrow", "MÉTHODE"));
        const heading = cloneStatic(".method-section h2", "reel-hero-title reel-hero-small");
        const paragraph = cloneStatic(".method-section > div > p", "reel-lead");
        const aside = method.querySelector(".method-aside");
        if (heading) content.append(heading);
        if (paragraph) content.append(paragraph);
        if (aside) {
          const strong = aside.querySelector("strong");
          const text = aside.querySelector("p");
          const tip = el("p", "reel-note");
          tip.append(el("strong", "", `✳ ${strong ? strong.textContent : ""} : `), document.createTextNode(text ? text.textContent : ""));
          content.append(tip);
        }
      }
    }
    const footer = document.querySelector(".site-footer");
    if (footer) {
      const lines = Array.from(footer.querySelectorAll(".footer-brand strong, .site-footer > p, .footer-bottom span")).map(node => node.textContent.trim()).filter(Boolean);
      const small = el("p", "reel-fineprint", lines.join(" · "));
      content.append(small);
    }
    const top = el("button", "reel-action", "↑ Revenir au début");
    top.type = "button";
    top.addEventListener("click", () => goTo(0));
    content.append(top);
    screen.append(content);
    return screen;
  }

  // ------------------------------------------------------------------ rendu des onglets

  function screens() {
    return ui ? Array.from(ui.reel.children).filter(node => node.classList.contains("reel-screen")) : [];
  }

  function articleScreens() {
    return screens().filter(node => node.dataset.kind === "article");
  }

  function attachObserver(list) {
    if (!observer) return;
    list.forEach(node => observer.observe(node));
  }

  function renderFil() {
    const filtered = app.getFilteredNews();
    const state = app.getState();
    const visible = filtered.slice(0, state.visibleCount);
    const ids = visible.map(item => String(item.id || item.url || item.title));
    const sameBase = renderedIds.length > 0 && renderedIds.length <= ids.length && renderedIds.every((id, index) => id === ids[index]) && ui.reel.dataset.tab === "fil";
    const hasMore = filtered.length > visible.length;

    if (sameBase && ids.length === renderedIds.length) {
      refreshEnd("fil", hasMore);
      autoLoading = false;
      return;
    }
    if (sameBase) {
      // Affichage progressif : ajout des articles suivants sans toucher à la position de lecture.
      const end = ui.reel.querySelector('[data-kind="end"]');
      const fragment = document.createDocumentFragment();
      const added = [];
      visible.slice(renderedIds.length).forEach((item, offset) => {
        const screen = buildArticleScreen(item, renderedIds.length + offset, filtered.length, 0);
        fragment.append(screen);
        added.push(screen);
      });
      ui.reel.insertBefore(fragment, end);
      attachObserver(added);
      renderedIds = ids;
      refreshEnd("fil", hasMore);
      autoLoading = false;
      return;
    }

    const keepId = currentScreen && currentScreen.dataset.kind === "article" ? currentScreen.dataset.id : null;
    const sameFeed = ui.reel.dataset.tab === "fil";
    rebuild("fil", () => {
      const list = [buildIntro("fil")];
      if (!filtered.length) {
        list.push(state.total === 0 ? buildLoadingMessage() : buildMessage("Aucun article dans cette sélection", "Essaie un autre mot-clé ou une autre catégorie.", "Réinitialiser les filtres", () => app.reset()));
      } else {
        visible.forEach((item, index) => list.push(buildArticleScreen(item, index, filtered.length, 0)));
      }
      list.push(buildEnd("fil", hasMore));
      return list;
    });
    renderedIds = ids;
    autoLoading = false;
    // Une mise à jour automatique des données ne doit pas faire perdre sa place au lecteur.
    if (sameFeed && keepId) {
      const target = ui.reel.querySelector(`[data-id="${CSS.escape(keepId)}"]`);
      if (target) target.scrollIntoView({ block: "start", behavior: "auto" });
    }
  }

  function buildLoadingMessage() {
    const failed = dom.statusMessage && !dom.statusMessage.hidden ? dom.statusMessage.textContent : "";
    return buildMessage("Les articles arrivent", failed || "La veille se charge. Si rien n’apparaît, la première collecte n’a peut-être pas encore été lancée.", "Actualiser", () => app.refresh());
  }

  function refreshEnd(kind, hasMore) {
    const old = ui.reel.querySelector('[data-kind="end"]');
    if (!old) return;
    const fresh = buildEnd(kind, hasMore);
    old.replaceWith(fresh);
    if (observer) observer.observe(fresh);
  }

  function renderMois() {
    const featured = app.getFeatured();
    rebuild("mois", () => {
      const list = [buildIntro("mois")];
      if (!featured.stories.length) {
        list.push(buildMessage("En attente des articles du mois", "Les 20 actualités du mois seront affichées après la prochaine collecte des flux.", "", null));
      } else {
        featured.stories.forEach((story, index) => list.push(buildArticleScreen(story, index, featured.stories.length, index + 1)));
      }
      list.push(buildEnd("mois", false));
      return list;
    });
  }

  function rebuild(kind, makeScreens) {
    closeAllAngles(null);
    if (observer) observer.disconnect();
    ui.reel.replaceChildren(...makeScreens());
    ui.reel.dataset.tab = kind;
    currentScreen = null;
    ui.reel.scrollTop = 0;
    attachObserver(screens());
    updateChrome();
  }

  // ------------------------------------------------------------------ navigation

  function goTo(index, smooth) {
    const list = screens();
    const target = list[Math.max(0, Math.min(list.length - 1, index))];
    if (target) target.scrollIntoView({ block: "start", behavior: smooth === false || reducedMotion.matches ? "auto" : "smooth" });
  }

  function step(delta) {
    const list = screens();
    const index = currentScreen ? list.indexOf(currentScreen) : 0;
    goTo(index + delta);
  }

  function setActive(screen) {
    if (currentScreen === screen) return;
    if (currentScreen) currentScreen.classList.remove("is-active");
    currentScreen = screen;
    screen.classList.add("is-active");
    updateChrome();
    maybeLoadMore();
  }

  function maybeLoadMore() {
    if (tab !== "fil" || autoLoading || !currentScreen) return;
    const articles = articleScreens();
    const index = articles.indexOf(currentScreen);
    if (index < 0) return;
    const filtered = app.getFilteredNews();
    if (index >= articles.length - 3 && filtered.length > articles.length) {
      autoLoading = true;
      app.showMore();
    }
  }

  function updateChrome() {
    if (!ui) return;
    const articles = articleScreens();
    const list = screens();
    const index = currentScreen ? articles.indexOf(currentScreen) : -1;
    let total = articles.length;
    if (tab === "fil") total = Math.max(total, app.getFilteredNews().length);
    const position = index + 1;
    ui.count.textContent = index >= 0 ? `${position} / ${total}` : `— / ${total}`;
    ui.bar.style.transform = `scaleX(${total ? Math.max(0, position) / total : 0})`;
    const at = currentScreen ? list.indexOf(currentScreen) : 0;
    ui.prev.disabled = at <= 0;
    ui.next.disabled = at >= list.length - 1;
    const state = app.getState();
    const parts = [];
    if (tab === "mois") parts.push("Les 20 infos du mois");
    else {
      parts.push(state.category === "Toutes" ? "Tous les articles" : state.category);
      if (state.query.trim()) parts.push(`« ${state.query.trim()} »`);
      if (state.sort === "source") parts.push("par média");
    }
    ui.context.textContent = parts.join(" · ");
    const active = (state.category !== "Toutes" ? 1 : 0) + (state.query.trim() ? 1 : 0) + (state.sort === "source" ? 1 : 0);
    ui.badge.hidden = active === 0;
    ui.badge.textContent = String(active);
    ui.filterButton.setAttribute("aria-label", active ? `Filtres, tri et options (${active} actif${active > 1 ? "s" : ""})` : "Filtres, tri et options");
  }

  function setTab(next, instant) {
    if (!ui || next === tab && ui.reel.dataset.tab === next) return;
    tab = next;
    ui.tabs.querySelectorAll("button").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.tab === tab)));
    renderedIds = [];
    if (tab === "fil") renderFil(); else renderMois();
    if (!instant) ui.live.textContent = tab === "fil" ? "Le fil d’actualité" : "Les 20 infos du mois";
  }

  // ------------------------------------------------------------------ feuille de filtres

  function syncSheet() {
    if (!ui) return;
    const refs = ui.sheet.refs;
    const state = app.getState();
    if (document.activeElement !== refs.input) refs.input.value = state.query;
    refs.select.value = state.sort;
    refs.chips.querySelectorAll(".category-chip").forEach(chip => chip.setAttribute("aria-pressed", String(chip.dataset.category === state.category)));
    refs.chips.querySelectorAll(".category-chip").forEach(chip => chip.classList.toggle("active", chip.dataset.category === state.category));
    refs.infoCount.textContent = dom.resultCount ? dom.resultCount.textContent : "";
    refs.infoUpdate.textContent = dom.updateLabel ? dom.updateLabel.textContent : "";
  }

  function openSheet(focusSearch) {
    if (!ui || ui.sheet.classList.contains("is-open")) return;
    sheetReturnFocus = document.activeElement;
    syncSheet();
    app.updateCategoryCounts();
    ui.sheet.classList.add("is-open");
    setInert([ui.reel, ui.top, ui.sub, ui.status], true);
    const refs = ui.sheet.refs;
    window.setTimeout(() => (focusSearch ? refs.input : refs.panel).focus({ preventScroll: true }), 30);
  }

  function closeSheet() {
    if (!ui || !ui.sheet.classList.contains("is-open")) return;
    ui.sheet.classList.remove("is-open");
    setInert([ui.reel, ui.top, ui.sub, ui.status], false);
    const target = sheetReturnFocus && document.contains(sheetReturnFocus) ? sheetReturnFocus : ui.reel;
    target.focus({ preventScroll: true });
    sheetReturnFocus = null;
  }

  function onSheetInteraction() {
    // Un changement de filtre ne concerne que le fil : on y revient pour en voir l'effet.
    if (tab !== "fil") setTab("fil", true);
    else goTo(0, false);
  }

  function wireSheet() {
    const refs = ui.sheet.refs;
    refs.input.addEventListener("input", () => { app.setQuery(refs.input.value); onSheetInteraction(); });
    refs.input.addEventListener("keydown", event => { if (event.key === "Enter") { event.preventDefault(); closeSheet(); } });
    refs.select.addEventListener("change", () => { app.setSort(refs.select.value); onSheetInteraction(); });
    refs.chips.addEventListener("click", event => {
      const chip = event.target.closest(".category-chip");
      if (!chip) return;
      app.setCategory(chip.dataset.category);
      onSheetInteraction();
    });
    ui.sheet.addEventListener("click", event => {
      if (event.target.closest("[data-close]")) { closeSheet(); return; }
      const action = event.target.closest("[data-act]");
      if (!action) {
        const view = event.target.closest("[data-view]");
        if (view) switchView(view.dataset.view);
        return;
      }
      if (action.dataset.act === "reset") { app.reset(); onSheetInteraction(); }
      if (action.dataset.act === "refresh") {
        action.disabled = true;
        action.setAttribute("aria-busy", "true");
        Promise.resolve(app.refresh()).finally(() => { action.disabled = false; action.removeAttribute("aria-busy"); });
      }
    });
    // Glisser la poignée (ou le panneau en haut de liste) vers le bas ferme la feuille.
    let startY = null;
    refs.panel.addEventListener("pointerdown", event => { if (refs.panel.scrollTop <= 0) startY = event.clientY; });
    refs.panel.addEventListener("pointerup", event => {
      if (startY !== null && event.clientY - startY > 90) closeSheet();
      startY = null;
    });
    refs.panel.addEventListener("pointercancel", () => { startY = null; });
  }

  function switchView(view) {
    if (view === "list") {
      writePref("list");
      closeSheet();
      disable();
      showReturnButton();
    }
  }

  // ------------------------------------------------------------------ état du service

  function syncStatus() {
    if (!ui) return;
    const text = dom.statusMessage && !dom.statusMessage.hidden ? dom.statusMessage.textContent.trim() : "";
    ui.status.hidden = !text;
    if (text) {
      ui.status.textContent = `⚠ ${text}`;
      ui.status.setAttribute("aria-expanded", "false");
      ui.status.classList.remove("is-open");
    }
  }

  function scheduleSync() {
    if (syncTimer) return;
    syncTimer = window.setTimeout(() => {
      syncTimer = 0;
      if (!ui) return;
      syncSheet();
      syncStatus();
      if (tab === "fil") renderFil(); else updateChrome();
      updateChrome();
    }, 60);
  }

  function onFeatured() {
    if (!ui) return;
    if (tab === "mois") renderMois();
  }

  // ------------------------------------------------------------------ événements

  function onShellClick(event) {
    const target = event.target;
    const tabButton = target.closest(".reel-tab");
    if (tabButton) { setTab(tabButton.dataset.tab); return; }
    if (target.closest(".reel-brand")) { goTo(0); return; }
    const nav = target.closest("[data-nav]");
    if (nav) { step(nav.dataset.nav === "next" ? 1 : -1); return; }
    const act = target.closest("[data-act]");
    if (!act) {
      if (target.closest(".reel-status")) {
        const open = ui.status.classList.toggle("is-open");
        ui.status.setAttribute("aria-expanded", String(open));
      }
      return;
    }
    if (act.dataset.act === "search") openSheet(true);
    else if (act.dataset.act === "filters") openSheet(false);
    else if (act.dataset.act === "angle") {
      const screen = act.closest(".reel-screen");
      if (screen.classList.contains("is-angle-open")) closeAngle(screen, true); else openAngle(screen);
    } else if (act.dataset.act === "angle-close") {
      closeAngle(act.closest(".reel-screen"), true);
    }
  }

  function onKeydown(event) {
    if (!ui) return;
    const sheetOpen = ui.sheet.classList.contains("is-open");
    if ((event.metaKey || event.ctrlKey) && String(event.key || "").toLowerCase() === "k") {
      event.preventDefault();
      openSheet(true);
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (sheetOpen) {
      if (event.key === "Escape") { event.preventDefault(); closeSheet(); }
      else if (event.key === "Tab") trapFocus(event);
      return;
    }
    const tag = (event.target && event.target.tagName || "").toLowerCase();
    if (tag === "input" || tag === "select" || tag === "textarea") return;
    switch (event.key) {
      case "ArrowDown": case "PageDown": case "j": event.preventDefault(); step(1); break;
      case "ArrowUp": case "PageUp": case "k": event.preventDefault(); step(-1); break;
      case "Home": event.preventDefault(); goTo(0); break;
      case "End": event.preventDefault(); goTo(screens().length - 1); break;
      case "ArrowRight": if (currentScreen && currentScreen.dataset.kind === "article") { event.preventDefault(); openAngle(currentScreen); } break;
      case "ArrowLeft": case "Escape": if (currentScreen && currentScreen.classList.contains("is-angle-open")) { event.preventDefault(); closeAngle(currentScreen, true); } break;
      default: break;
    }
  }

  function trapFocus(event) {
    const focusable = Array.from(ui.sheet.querySelectorAll("button:not([disabled]), input, select, [tabindex]:not([tabindex='-1'])")).filter(node => node.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && (document.activeElement === first || document.activeElement === ui.sheet.refs.panel)) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }

  // Balayage horizontal : vers la gauche, l'analyse « Pourquoi c’est important » apparaît ; vers la droite, elle se ferme.
  function wireSwipe() {
    let start = null;
    ui.reel.addEventListener("pointerdown", event => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      start = { x: event.clientX, y: event.clientY, t: performance.now(), screen: event.target.closest(".reel-screen"), inPanel: !!event.target.closest(".reel-angle") };
    });
    ui.reel.addEventListener("pointerup", event => {
      if (!start) return;
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      const quick = performance.now() - start.t < 800;
      const { screen, inPanel } = start;
      start = null;
      if (!screen || !quick) return;
      if (Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy) * 1.6) {
        if (dx < 0) openAngle(screen); else closeAngle(screen, true);
      } else if (inPanel && dy > 90 && Math.abs(dx) < 60) {
        const panel = screen.querySelector(".reel-angle");
        if (panel && panel.scrollTop <= 0) closeAngle(screen, true);
      }
    });
    ui.reel.addEventListener("pointercancel", () => { start = null; });
  }

  // ------------------------------------------------------------------ activation

  function enable() {
    if (ui) return;
    removeReturnButton();
    ui = buildShell();
    document.body.append(ui.shell);
    root.classList.add("reel-on");
    if (dom.skipLink) dom.skipLink.setAttribute("href", "#reel");
    if ("IntersectionObserver" in window) {
      observer = new IntersectionObserver(entries => {
        entries.forEach(entry => { if (entry.isIntersecting) setActive(entry.target); });
      }, { root: ui.reel, threshold: 0.6 });
      ui.reel.classList.add("reel-anim");
    }
    ui.shell.addEventListener("click", onShellClick);
    wireSheet();
    wireSwipe();
    document.addEventListener("keydown", onKeydown);
    document.addEventListener("actusup:updated", scheduleSync);
    document.addEventListener("actusup:featured", onFeatured);
    if (dom.statusMessage && "MutationObserver" in window) {
      statusObserver = new MutationObserver(syncStatus);
      statusObserver.observe(dom.statusMessage, { attributes: true, childList: true, characterData: true, subtree: true });
    }
    tab = "fil";
    renderedIds = [];
    syncSheet();
    syncStatus();
    renderFil();
  }

  function disable() {
    if (!ui) return;
    document.removeEventListener("keydown", onKeydown);
    document.removeEventListener("actusup:updated", scheduleSync);
    document.removeEventListener("actusup:featured", onFeatured);
    if (observer) observer.disconnect();
    if (statusObserver) statusObserver.disconnect();
    observer = statusObserver = null;
    window.clearTimeout(syncTimer);
    syncTimer = 0;
    ui.shell.remove();
    ui = null;
    currentScreen = null;
    root.classList.remove("reel-on");
    if (dom.skipLink) dom.skipLink.setAttribute("href", "#main");
  }

  function showReturnButton() {
    if (returnButton || !phone.matches) return;
    returnButton = el("button", "reel-return", "Fil plein écran");
    returnButton.type = "button";
    returnButton.setAttribute("aria-label", "Revenir au fil plein écran");
    returnButton.addEventListener("click", () => {
      writePref("reel");
      removeReturnButton();
      enable();
    });
    document.body.append(returnButton);
  }

  function removeReturnButton() {
    if (returnButton) returnButton.remove();
    returnButton = null;
  }

  function sync() {
    if (phone.matches) {
      if (readPref() === "list") showReturnButton(); else enable();
    } else {
      removeReturnButton();
      disable();
    }
  }

  if (phone.addEventListener) phone.addEventListener("change", sync); else if (phone.addListener) phone.addListener(sync);
  sync();
})();
