'use strict';
/* Moodads - interface (phase 1 : bibliothèque, ajout manuel, paramètres) */

// ---------- Données de référence ----------
const COUNTRIES = [
  ['FR', 'France'], ['CH', 'Suisse'], ['BE', 'Belgique'], ['LU', 'Luxembourg'], ['CA', 'Canada'],
  ['DE', 'Allemagne'], ['AT', 'Autriche'], ['IT', 'Italie'], ['ES', 'Espagne'], ['PT', 'Portugal'],
  ['NL', 'Pays-Bas'], ['GB', 'Royaume-Uni'], ['IE', 'Irlande'], ['SE', 'Suède'], ['DK', 'Danemark'],
  ['NO', 'Norvège'], ['FI', 'Finlande'], ['PL', 'Pologne'], ['US', 'États-Unis'], ['MX', 'Mexique'],
  ['BR', 'Brésil'], ['AU', 'Australie'], ['AE', 'Émirats arabes unis'], ['MA', 'Maroc'], ['JP', 'Japon'],
];
const COUNTRY_NAME = Object.fromEntries(COUNTRIES);
const PLATFORMS = ['Instagram', 'Facebook', 'TikTok', 'Pinterest', 'YouTube', 'Google', 'LinkedIn', 'Snapchat', 'Autre'];
const TYPES = [['video', 'Vidéo'], ['static', 'Statique'], ['carousel', 'Carrousel']];
const TYPE_LABEL = Object.fromEntries(TYPES);
const RATIOS = ['9:16', '4:5', '2:3', '1:1', '16:9', 'Autre'];
const CATS = [['hook', 'Hook'], ['angle', 'Angle'], ['style', 'Style visuel'], ['secteur', 'Secteur']];
const CAT_LABEL = Object.fromEntries(CATS);

const ICON = {
  search: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  link: '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></svg>',
  play: '<svg width="10" height="10" viewBox="0 0 10 10"><path d="M2 1l7 4-7 4z" fill="currentColor"/></svg>',
  upload: '<svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/></svg>',
};

// ---------- État ----------
const state = { tags: [], settings: {}, filters: loadFilters(), dirty: false };

function loadFilters() {
  const base = { q: '', type: [], platform: [], country: [], ratio: [], tags: [], sort: 'recent', folder: null };
  try {
    const saved = JSON.parse(localStorage.getItem('moodads.filters') || '{}');
    return { ...base, ...saved, q: '' };
  } catch { return base; }
}
function saveFilters() {
  try {
    const { q, ...rest } = state.filters;
    localStorage.setItem('moodads.filters', JSON.stringify(rest));
  } catch { /* stockage indisponible : sans importance */ }
}
function filtersActive() {
  const f = state.filters;
  return Boolean(f.q || f.type.length || f.platform.length || f.country.length || f.ratio.length || f.tags.length);
}

// ---------- Utilitaires ----------
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
/** Adresse de l'image passant par Moodads (repli si le navigateur bloque l'image d'origine). */
function px(url) {
  return url && /^https:\/\//.test(url) ? `/img?u=${encodeURIComponent(url)}` : (url || '');
}
/**
 * Attributs d'une image externe : chargement direct (rapide, en parallèle) puis, si le navigateur
 * la bloque (protection anti-pistage), repli automatique sur Moodads.
 */
function imgSrc(url) {
  return `src="${esc(url)}" data-fb="${esc(px(url))}" referrerpolicy="no-referrer" decoding="async"`;
}
document.addEventListener('error', e => {
  const img = e.target;
  if (img instanceof HTMLImageElement && img.dataset.fb && !img.dataset.fbUsed) {
    img.dataset.fbUsed = '1';
    img.dataset.fbJust = '1';  // les gestionnaires « Aperçu indisponible » ignorent ce premier échec
    img.src = img.dataset.fb;
  }
}, true);
/** Vrai si l'échec d'image est définitif (le repli par Moodads a aussi échoué). */
function imgFailed(img) {
  if (img.dataset.fbJust) { delete img.dataset.fbJust; return false; }
  return true;
}

/** Tri commun à toutes les sources (`date` en secondes Unix, `views`, `score` de pertinence). */
const SORTERS = {
  recent: (a, b) => (b.date || 0) - (a.date || 0),
  oldest: (a, b) => (a.date || 0) - (b.date || 0),
  views: (a, b) => (b.views || 0) - (a.views || 0),
  relevance: (a, b) => (b.score || 0) - (a.score || 0) || (b.views || 0) - (a.views || 0),
};
function sortBy(items, mode) {
  return [...items].sort(SORTERS[mode] || SORTERS.recent);
}
/** Menu « Trier » ; `onChange` reçoit la valeur choisie. */
function sortSelect(options, value, onChange) {
  const s = el(`<select class="chip" aria-label="Trier">${optionsHtml(options, value)}</select>`);
  s.addEventListener('change', () => onChange(s.value));
  return s;
}
const agoFromUnix = ts => (ts ? fmtAgo(new Date(ts * 1000).toISOString()) : '');

/** Grille affichée par paquets (évite de charger des centaines d'images d'un coup). */
/**
 * Grille affichée par paquets : évite de charger des dizaines d'images d'un coup.
 * Un bouton « Charger plus » en fin de liste affiche le paquet suivant ; `loadMore`
 * (facultatif) va chercher de nouveaux visuels à la source quand tout est affiché.
 */
function pagedGrid(items, makeCard, { step = 24, loadMore = null, loadMoreLabel = 'Charger plus de visuels' } = {}) {
  const wrap = el('<div></div>');
  const grid = el('<div class="grid"></div>');
  const more = el('<div class="more-wrap"><button type="button" class="btn btn-more"></button></div>');
  const btn = $('button', more);
  let shown = 0;
  const paint = () => {
    const left = items.length - shown;
    if (left > 0) { btn.textContent = `Charger plus (${left} de plus)`; more.hidden = false; }
    else if (loadMore) { btn.textContent = loadMoreLabel; more.hidden = false; }
    else more.hidden = true;
  };
  const next = () => {
    items.slice(shown, shown + step).forEach(it => grid.append(makeCard(it)));
    shown = Math.min(items.length, shown + step);
    paint();
  };
  btn.addEventListener('click', async () => {
    if (shown < items.length) { next(); return; }
    if (!loadMore) return;
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner small" aria-hidden="true"></span> Chargement…';
    try {
      const fresh = await loadMore();
      if (fresh === null) { loadMore = null; toast('Tous les visuels disponibles pour cette recherche sont affichés.'); }
      else if (fresh.length) { items = items.concat(fresh); next(); return; }
      else toast('Pas de nouveaux visuels dans ce lot : clique encore pour essayer le suivant.');
    } catch (e) { toast(e.message, true); }
    finally { btn.disabled = false; paint(); }
  });
  wrap.append(grid, more);
  next();
  return wrap;
}
function el(html) { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; }
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
function domain(url) { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } }
function fmtDate(iso) { try { return new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }); } catch { return ''; } }
function stars(n) { return n ? '★'.repeat(n) + '☆'.repeat(5 - n) : ''; }
function tagById(id) { return state.tags.find(t => t.id === id); }

async function api(path, opts = {}) {
  const init = { method: opts.method || 'GET', headers: {} };
  if (opts.body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(opts.body); }
  let res;
  try { res = await fetch('/api' + path, init); }
  catch { throw new Error('Le serveur Moodads ne répond pas. Vérifie que la fenêtre noire est toujours ouverte.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Une erreur est survenue.');
  return data;
}

function toast(msg, isError = false) {
  const t = el(`<div class="toast${isError ? ' err' : ''}">${esc(msg)}</div>`);
  $('#toasts').append(t);
  setTimeout(() => t.remove(), isError ? 5000 : 2600);
}

function ratioOf(w, h) {
  if (!w || !h) return '';
  const r = w / h;
  const opts = [['9:16', 9 / 16], ['2:3', 2 / 3], ['4:5', 4 / 5], ['1:1', 1], ['16:9', 16 / 9]];
  let best = '', diff = Infinity;
  for (const [name, v] of opts) { const d = Math.abs(r - v) / v; if (d < diff) { diff = d; best = name; } }
  return diff < 0.05 ? best : 'Autre';
}

function readAsBase64(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result).split(',')[1] || '');
    fr.onerror = () => reject(new Error('Impossible de lire le fichier.'));
    fr.readAsDataURL(file);
  });
}

function optionsHtml(list, selected, emptyLabel) {
  const empty = emptyLabel !== undefined ? `<option value="">${esc(emptyLabel)}</option>` : '';
  return empty + list.map(([v, l]) => `<option value="${esc(v)}"${v === selected ? ' selected' : ''}>${esc(l)}</option>`).join('');
}
const countryOptions = sel => optionsHtml(COUNTRIES.map(([c, n]) => [c, `${n} (${c})`]), sel, 'Non précisé');
const platformOptions = sel => optionsHtml(PLATFORMS.map(p => [p, p]), sel, 'Non précisée');
const ratioOptions = sel => optionsHtml(RATIOS.map(r => [r, r]), sel, 'Non précisé');

// ---------- Popover à choix multiples ----------
let openPop = null;
function closePopover() {
  if (!openPop) return;
  openPop.remove();
  openPop = null;
  document.removeEventListener('mousedown', onOutside, true);
}
function onOutside(e) { if (openPop && !openPop.contains(e.target) && !openPop._anchor.contains(e.target)) closePopover(); }
function openPopover(anchor, content) {
  closePopover();
  const pop = el('<div class="popover" role="dialog"></div>');
  pop.append(content);
  pop._anchor = anchor;
  document.body.append(pop);
  const r = anchor.getBoundingClientRect();
  pop.style.top = `${r.bottom + 6}px`;
  pop.style.maxHeight = `${Math.max(220, innerHeight - r.bottom - 24)}px`;
  pop.style.left = `${Math.max(12, Math.min(r.left, innerWidth - pop.offsetWidth - 12))}px`;
  openPop = pop;
  setTimeout(() => document.addEventListener('mousedown', onOutside, true));
  const first = pop.querySelector('input');
  if (first) first.focus();
}

/**
 * Puce de filtre qui ouvre une liste à cocher.
 * options : [{ value, label, group?, code? }]
 */
function multiChip({ label, options, selected, onChange, searchable = false, shortcuts = [], summary }) {
  let current = [...selected];
  const chip = el('<button type="button" class="chip"></button>');
  const paint = () => {
    chip.classList.toggle('on', current.length > 0);
    const txt = current.length ? (summary ? summary(current) : `${label} <span class="count">${current.length}</span>`) : label;
    chip.innerHTML = `${txt} <span class="caret">▼</span>`;
  };
  const commit = () => { paint(); onChange([...current]); };
  chip.addEventListener('click', () => {
    if (openPop && openPop._anchor === chip) { closePopover(); return; }
    const box = el('<div></div>');
    if (shortcuts.length) {
      const sc = el('<div class="shortcuts"></div>');
      shortcuts.forEach(v => {
        const o = options.find(x => x.value === v);
        if (!o) return;
        const b = el(`<button type="button" class="chip btn-sm${current.includes(v) ? ' on' : ''}">${esc(o.label)}</button>`);
        b.addEventListener('click', () => {
          current = current.includes(v) ? current.filter(x => x !== v) : [...current, v];
          b.classList.toggle('on', current.includes(v));
          const cb = box.querySelector(`input[value="${CSS.escape(v)}"]`);
          if (cb) cb.checked = current.includes(v);
          commit();
        });
        sc.append(b);
      });
      box.append(sc);
    }
    let search = null;
    if (searchable) {
      search = el('<input class="field" type="search" placeholder="Rechercher…" aria-label="Rechercher">');
      box.append(search);
    }
    const list = el('<div></div>');
    let lastGroup = null;
    options.forEach(o => {
      if (o.group && o.group !== lastGroup) { list.append(el(`<div class="group-title">${esc(o.group)}</div>`)); lastGroup = o.group; }
      const row = el(`<label class="opt"><input type="checkbox" value="${esc(o.value)}"${current.includes(o.value) ? ' checked' : ''}><span>${esc(o.label)}</span>${o.code ? `<span class="code">${esc(o.code)}</span>` : ''}</label>`);
      row.dataset.search = `${o.label} ${o.code || ''} ${o.group || ''}`.toLowerCase();
      row.querySelector('input').addEventListener('change', e => {
        current = e.target.checked ? [...current, o.value] : current.filter(x => x !== o.value);
        $$('.shortcuts .chip', box).forEach(b => {
          const sv = shortcuts.find(s => options.find(x => x.value === s)?.label === b.textContent);
          if (sv) b.classList.toggle('on', current.includes(sv));
        });
        commit();
      });
      list.append(row);
    });
    box.append(list);
    if (search) {
      search.addEventListener('input', () => {
        const q = search.value.trim().toLowerCase();
        $$('label.opt', list).forEach(r => { r.style.display = !q || r.dataset.search.includes(q) ? '' : 'none'; });
        $$('.group-title', list).forEach(g => { g.style.display = q ? 'none' : ''; });
      });
    }
    const foot = el('<div class="pop-foot"><button type="button" class="link-btn">Tout effacer</button><button type="button" class="btn btn-sm btn-primary">OK</button></div>');
    foot.children[0].addEventListener('click', () => {
      current = [];
      $$('input[type=checkbox]', box).forEach(c => { c.checked = false; });
      $$('.shortcuts .chip', box).forEach(b => b.classList.remove('on'));
      commit();
    });
    foot.children[1].addEventListener('click', closePopover);
    box.append(foot);
    openPopover(chip, box);
  });
  paint();
  return chip;
}

// ---------- Composants ----------
const ASPECT = { '9:16': '9 / 16', '4:5': '4 / 5', '2:3': '2 / 3', '1:1': '1 / 1', '16:9': '16 / 9' };

function mediaHtml(f, inDrawer = false) {
  // Réserve la place du visuel avant son chargement, pour que la grille ne saute pas.
  const ar = !inDrawer && ASPECT[f.ratio] ? ` style="aspect-ratio:${ASPECT[f.ratio]};object-fit:cover"` : '';
  if (!f.media_url) {
    const box = ASPECT[f.ratio] ? ` style="aspect-ratio:${ASPECT[f.ratio]}"` : '';
    return `<div class="placeholder"${box}><div>${ICON.link}<div>${esc(domain(f.source_url) || 'Lien')}</div></div></div>`;
  }
  if ((f.mime || '').startsWith('video/')) {
    return inDrawer
      ? `<video src="${f.media_url}" controls playsinline preload="metadata"></video>`
      : `<video src="${f.media_url}#t=0.1" muted loop playsinline preload="metadata"${ar}></video>`;
  }
  return `<img src="${f.media_url}" alt="${esc(f.title || 'Pub enregistrée')}"${inDrawer ? '' : ' loading="lazy"'}${ar}>`;
}

function cardEl(f, { library = false } = {}) {
  const title = f.title || f.advertiser || 'Sans titre';
  const sub = [f.platform, f.country, f.advertiser && f.title ? f.advertiser : ''].filter(Boolean);
  const tags = f.tags.slice(0, 3).map(t => `<span class="tag">${esc(t.name)}</span>`).join('')
    + (f.tags.length > 3 ? `<span class="tag">+${f.tags.length - 3}</span>` : '');
  const card = el(`
    <article class="card" tabindex="0" aria-label="${esc(title)}">
      <div class="card-media">
        ${mediaHtml(f)}
        <span class="badge tl">${f.media_type === 'video' ? ICON.play : ''}${esc(TYPE_LABEL[f.media_type] || '')}</span>
        ${f.ratio ? `<span class="badge tr">${esc(f.ratio)}</span>` : ''}
      </div>
      <div class="card-body">
        <div class="card-title">${esc(title)}</div>
        <div class="card-sub">${sub.map(esc).join('<span class="dot"></span>')}${f.rating ? `${sub.length ? '<span class="dot"></span>' : ''}<span class="stars">${stars(f.rating)}</span>` : ''}</div>
        ${tags ? `<div class="card-tags">${tags}</div>` : ''}
      </div>
    </article>`);
  const video = card.querySelector('video');
  if (video) {
    card.addEventListener('mouseenter', () => { video.play().catch(() => {}); });
    card.addEventListener('mouseleave', () => { video.pause(); });
  }
  const open = () => openDrawer(f.id);
  // Bouton « + » : déplacer la pub vers un autre dossier.
  $('.card-media', card).append(plusButton({
    title: 'Déplacer vers…', current: f.folder_id ?? null,
    onPick: async folderId => {
      if ((f.folder_id ?? null) === folderId) return;
      await moveToFolder([f.id], folderId);
      f.folder_id = folderId;
    },
  }));
  if (library) {
    // Bibliothèque : sélection multiple et glisser-déposer vers un dossier.
    card.dataset.id = f.id;
    card.draggable = true;
    if (state.selected?.has(f.id)) card.classList.add('selected');
    const box = el(`<button type="button" class="sel" aria-label="Sélectionner ${esc(title)}"><span aria-hidden="true">✓</span></button>`);
    box.addEventListener('click', e => { e.stopPropagation(); toggleSelect(card, f.id); });
    $('.card-media', card).append(box);
    card.addEventListener('dragstart', e => {
      const ids = state.selected?.has(f.id) ? [...state.selected] : [f.id];
      e.dataTransfer.setData('text/moodads-ids', ids.join(','));
      e.dataTransfer.effectAllowed = 'move';
      document.body.classList.add('dragging');
    });
    card.addEventListener('dragend', () => document.body.classList.remove('dragging'));
  }
  card.addEventListener('click', e => {
    if (library && (state.selected?.size || e.ctrlKey || e.metaKey || e.shiftKey)) { toggleSelect(card, f.id); return; }
    open();
  });
  card.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
  return card;
}

function gridEl(favs, opts = {}) {
  const grid = el('<div class="grid"></div>');
  favs.forEach(f => grid.append(cardEl(f, opts)));
  return grid;
}

function ratingEl(value, onChange) {
  let v = value || 0;
  const wrap = el('<div class="rating" role="radiogroup" aria-label="Note"></div>');
  const paint = () => $$('button', wrap).forEach((b, i) => b.classList.toggle('on', i < v));
  for (let i = 1; i <= 5; i++) {
    const b = el(`<button type="button" aria-label="${i} sur 5">★</button>`);
    b.addEventListener('click', () => { v = v === i ? 0 : i; paint(); onChange(v); });
    wrap.append(b);
  }
  paint();
  return wrap;
}

function tagPicker(selectedIds, onChange) {
  const selected = new Set(selectedIds);
  const wrap = el('<div class="tag-picker"></div>');
  const render = () => {
    wrap.innerHTML = '';
    CATS.forEach(([cat, catLabel]) => {
      const group = el(`<div class="tag-group"><div class="lbl">${esc(catLabel)}</div><div class="tag-chips"></div></div>`);
      const chips = $('.tag-chips', group);
      state.tags.filter(t => t.category === cat).forEach(t => {
        const c = el(`<button type="button" class="chip${selected.has(t.id) ? ' on' : ''}" aria-pressed="${selected.has(t.id)}">${esc(t.name)}</button>`);
        c.addEventListener('click', () => {
          selected.has(t.id) ? selected.delete(t.id) : selected.add(t.id);
          c.classList.toggle('on', selected.has(t.id));
          c.setAttribute('aria-pressed', selected.has(t.id));
          onChange([...selected]);
        });
        chips.append(c);
      });
      const add = el(`<span class="tag-add"><input type="text" placeholder="+ nouveau" aria-label="Nouveau tag ${esc(catLabel)}" maxlength="60"></span>`);
      $('input', add).addEventListener('keydown', async e => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        const name = e.target.value.trim();
        if (!name) return;
        try {
          const tag = await api('/tags', { method: 'POST', body: { name, category: cat } });
          if (!tagById(tag.id)) state.tags.push(tag);
          selected.add(tag.id);
          onChange([...selected]);
          render();
          $(`.tag-group:nth-child(${CATS.findIndex(c => c[0] === cat) + 1}) input`, wrap)?.focus();
        } catch (err) { toast(err.message, true); }
      });
      chips.append(add);
      wrap.append(group);
    });
  };
  render();
  return wrap;
}

/** Lecteur officiel intégré (TikTok, YouTube) pour une pub ajoutée par lien. */
function embedUrl(f) {
  const [src, id] = (f.external_id || '').split(':');
  if (!id) return '';
  if (src === 'tiktok') return `https://www.tiktok.com/embed/v2/${encodeURIComponent(id)}`;
  if (src === 'youtube' && /^[\w-]{6,20}$/.test(id)) return `https://www.youtube-nocookie.com/embed/${id}`;
  return '';
}

// ---------- Tiroir de détail ----------
async function openDrawer(id) {
  let f;
  try {
    if (!state.folders) await loadFolders();
    f = await api(`/favorites/${id}`);
  } catch (e) { toast(e.message, true); return; }
  closeDrawer();
  const root = $('#drawer-root');
  const overlay = el('<div class="overlay"></div>');
  const drawer = el(`
    <aside class="drawer" role="dialog" aria-modal="true" aria-label="Détail de la pub">
      <div class="drawer-head"><h2>Détail de la pub</h2><button type="button" class="btn btn-ghost btn-sm" data-close aria-label="Fermer">✕</button></div>
      <div class="drawer-body">
        <div class="drawer-media">${mediaHtml(f, true)}</div>
        ${(f.external_id || '').startsWith('tiktok:') ? `<div class="stat-tiles" data-tt-stats>
          <div class="tile loading"><b>…</b><span>vues</span></div><div class="tile loading"><b>…</b><span>j'aime</span></div>
          <div class="tile loading"><b>…</b><span>commentaires</span></div><div class="tile loading"><b>…</b><span>partages</span></div></div>
          <div class="muted small" data-tt-stats-more><span class="spinner small" aria-hidden="true"></span> Chargement des statistiques TikTok (environ 10 secondes)…</div>` : ''}
        <div class="media-actions">
          ${embedUrl(f) ? `<button type="button" class="btn btn-sm" data-play>▶ Lire la vidéo ${esc(f.platform)}</button>` : ''}
          <label class="btn btn-sm">${f.file ? 'Remplacer le fichier' : 'Ajouter le fichier (vidéo ou image)'}<input type="file" accept="image/*,video/*" hidden data-file></label>
        </div>
        <div class="form-grid">
          <div class="full"><label class="lbl" for="d-title">Titre ou description courte</label><input id="d-title" class="field" data-k="title" value="${esc(f.title)}"></div>
          <div><label class="lbl" for="d-adv">Annonceur</label><input id="d-adv" class="field" data-k="advertiser" value="${esc(f.advertiser)}"></div>
          <div><label class="lbl" for="d-plat">Plateforme</label><select id="d-plat" class="field" data-k="platform">${platformOptions(f.platform)}</select></div>
          <div><label class="lbl" for="d-country">Pays</label><select id="d-country" class="field" data-k="country">${countryOptions(f.country)}</select></div>
          <div><label class="lbl" for="d-type">Type</label><select id="d-type" class="field" data-k="media_type">${optionsHtml(TYPES, f.media_type)}</select></div>
          <div><label class="lbl" for="d-ratio">Ratio</label><select id="d-ratio" class="field" data-k="ratio">${ratioOptions(f.ratio)}</select></div>
          <div><label class="lbl">Note</label><div data-rating></div></div>
          <div class="full"><label class="lbl" for="d-url">Lien source</label><input id="d-url" class="field" type="url" data-k="source_url" placeholder="https://…" value="${esc(f.source_url)}"></div>
          <div class="full"><label class="lbl">Tags</label><div data-tags></div></div>
          <div class="full"><label class="lbl" for="d-folder">Dossier</label><select id="d-folder" class="field" data-k="folder_id">${folderOptions(f.folder_id)}</select></div>
          <div class="full"><label class="lbl" for="d-notes">Notes</label><textarea id="d-notes" class="field" data-k="notes" placeholder="Ce qui t'a plu, idée à réutiliser…">${esc(f.notes)}</textarea></div>
        </div>
        <div class="muted" style="font-size:12px">Enregistrée le ${esc(fmtDate(f.created_at))}</div>
      </div>
      <div class="drawer-foot">
        <button type="button" class="btn btn-ghost btn-danger btn-sm" data-delete>Supprimer</button>
        <span class="save-state" aria-live="polite"></span>
        ${f.source_url ? `<a class="btn btn-sm" href="${esc(f.source_url)}" target="_blank" rel="noopener noreferrer">Ouvrir la source ↗</a>` : '<span></span>'}
      </div>
    </aside>`);
  root.append(overlay, drawer);

  const saveState = $('.save-state', drawer);
  let pending = {};
  const flush = async () => {
    const body = pending; pending = {};
    if (!Object.keys(body).length) return;
    saveState.textContent = 'Enregistrement…';
    try {
      await api(`/favorites/${id}`, { method: 'PATCH', body });
      saveState.textContent = 'Modifications enregistrées';
      state.dirty = true;
    } catch (e) { saveState.textContent = ''; toast(e.message, true); }
  };
  const later = debounce(flush, 500);
  const queue = (patch, now = false) => { Object.assign(pending, patch); now ? flush() : later(); };

  $$('[data-k]', drawer).forEach(input => {
    const k = input.dataset.k;
    if (input.tagName === 'SELECT') input.addEventListener('change', () => queue({ [k]: input.value }, true));
    else if (k === 'source_url') input.addEventListener('change', () => queue({ [k]: input.value.trim() }, true));
    else input.addEventListener('input', () => queue({ [k]: input.value }));
  });
  $('[data-rating]', drawer).append(ratingEl(f.rating, v => queue({ rating: v }, true)));
  // Vidéo TikTok enregistrée : statistiques à jour (vues gardées dans les notes à l'enregistrement).
  if ((f.external_id || '').startsWith('tiktok:')) {
    const vid = f.external_id.split(':')[1];
    const m = (f.notes || '').match(/([\d\s  ]+)\s*vues/);
    const savedViews = m ? parseInt(m[1].replace(/\D/g, ''), 10) : 0;
    api(`/tiktok/video?id=${encodeURIComponent(vid)}`).then(s => {
      const tiles = $('[data-tt-stats]', drawer);
      if (!tiles) return;
      const views = s.views || savedViews;
      tiles.innerHTML = [[views ? fmtCompact(views) : '—', 'vues'], [fmtCompact(s.likes), 'j\'aime'],
        [fmtCompact(s.comments), 'commentaires'], [fmtCompact(s.shares), 'partages']]
        .map(([n, l]) => `<div class="tile"><b>${n}</b><span>${l}</span></div>`).join('');
      const eng = views ? (s.likes + s.comments + s.shares) / views * 100 : null;
      $('[data-tt-stats-more]', drawer).innerHTML = [
        eng !== null ? `<b>Taux d'engagement : ${eng.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %</b>` : '',
        s.duration ? `Durée : ${Math.floor(s.duration / 60)} min ${String(s.duration % 60).padStart(2, '0')}` : '',
        'Chiffres actuels du lecteur officiel TikTok.'].filter(Boolean).join(' · ');
    }).catch(e => {
      const more = $('[data-tt-stats-more]', drawer);
      if (more) more.textContent = `Statistiques TikTok indisponibles : ${e.message}`;
      $('[data-tt-stats]', drawer)?.remove();
    });
  }
  $('[data-play]', drawer)?.addEventListener('click', e => {
    const tall = (f.external_id || '').startsWith('tiktok:') || f.ratio === '9:16';
    $('.drawer-media', drawer).innerHTML = `<iframe class="embed${tall ? ' tall' : ''}" src="${esc(embedUrl(f))}" title="Lecteur ${esc(f.platform)}" allow="encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
    e.currentTarget.remove();
  });
  $('[data-file]', drawer).addEventListener('change', async e => {
    const file = e.target.files[0];
    if (!file) return;
    if (file.size > 200 * 1024 * 1024) { toast('Fichier trop lourd (200 Mo maximum).', true); return; }
    saveState.textContent = 'Envoi du fichier…';
    try {
      await api(`/favorites/${id}/file`, { method: 'POST', body: { file: { name: file.name, mime: file.type, data: await readAsBase64(file) } } });
      toast('Fichier ajouté à la pub');
      state.dirty = true;
      await flush();
      closeDrawer();
      openDrawer(id);
    } catch (err) { saveState.textContent = ''; toast(err.message, true); }
  });
  $('[data-tags]', drawer).append(tagPicker(f.tags.map(t => t.id), ids => queue({ tag_ids: ids }, true)));

  const close = async () => { await flush(); closeDrawer(); };
  overlay.addEventListener('click', close);
  $('[data-close]', drawer).addEventListener('click', close);
  $('[data-delete]', drawer).addEventListener('click', async () => {
    if (!confirm('Supprimer cette pub de ta bibliothèque ? Le fichier enregistré sera effacé.')) return;
    try {
      await api(`/favorites/${id}`, { method: 'DELETE' });
      state.dirty = true;
      closeDrawer();
      toast('Pub supprimée');
    } catch (e) { toast(e.message, true); }
  });
  drawer._close = close;
  $('[data-close]', drawer).focus();
}

function closeDrawer() {
  const root = $('#drawer-root');
  if (!root.children.length) return;
  $$('video', root).forEach(v => v.pause());
  root.innerHTML = '';
  if (state.dirty) { state.dirty = false; route(); }
}

// ---------- Modale d'ajout ----------
function openAddModal(initialFile = null, preset = {}) {
  if ($('#modal-root').children.length) return;
  const defaultCountry = preset.country || (state.settings.default_countries || [])[0] || 'FR';
  const data = { file: null, media_type: 'static', ratio: '', rating: 0, tag_ids: [] };
  const wrap = el(`
    <div class="modal-wrap">
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="add-title">
        <div class="modal-head"><h2 id="add-title">Ajouter une pub</h2><button type="button" class="btn btn-ghost btn-sm" data-close aria-label="Fermer">✕</button></div>
        <div class="modal-body">
          <div>
            <div class="dropzone" tabindex="0" role="button" aria-label="Choisir une image ou une vidéo">
              <div class="hint">${ICON.upload}<b>Dépose une capture ou une vidéo</b>ou clique pour choisir un fichier<br>ou colle une capture avec <kbd>Ctrl</kbd> + <kbd>V</kbd></div>
            </div>
            <input type="file" accept="image/*,video/*" hidden>
            <div class="detected"></div>
          </div>
          <div class="form-grid">
            <div class="full"><label class="lbl" for="a-url">Lien de la pub (optionnel si tu ajoutes un fichier)</label><input id="a-url" class="field" type="url" placeholder="https://…"></div>
            <div class="full"><label class="lbl" for="a-title">Titre ou description courte</label><input id="a-title" class="field" placeholder="Ex. : UGC sérum, hook question"></div>
            <div><label class="lbl" for="a-adv">Annonceur</label><input id="a-adv" class="field" placeholder="Nom de la marque"></div>
            <div><label class="lbl" for="a-plat">Plateforme</label><select id="a-plat" class="field">${platformOptions(preset.platform || '')}</select></div>
            <div><label class="lbl" for="a-country">Pays</label><select id="a-country" class="field">${countryOptions(defaultCountry)}</select></div>
            <div><label class="lbl" for="a-type">Type</label><select id="a-type" class="field">${optionsHtml(TYPES, 'static')}</select></div>
            <div><label class="lbl" for="a-ratio">Ratio</label><select id="a-ratio" class="field">${ratioOptions('')}</select></div>
            <div><label class="lbl">Note</label><div data-rating></div></div>
            <div class="full"><label class="lbl">Tags</label><div data-tags></div></div>
            <div class="full"><label class="lbl" for="a-folder">Dossier</label><select id="a-folder" class="field">${folderOptions(preset.folder ?? (typeof state.filters.folder === 'number' ? state.filters.folder : null))}</select></div>
            <div class="full"><label class="lbl" for="a-notes">Notes</label><textarea id="a-notes" class="field" placeholder="Ce qui t'a plu, idée à réutiliser…"></textarea></div>
          </div>
        </div>
        <div class="modal-foot"><button type="button" class="btn" data-close>Annuler</button><button type="button" class="btn btn-primary" data-save>Enregistrer</button></div>
      </div>
    </div>`);
  $('#modal-root').append(wrap);

  const zone = $('.dropzone', wrap);
  const input = $('input[type=file]', wrap);
  const detected = $('.detected', wrap);
  let previewUrl = null;

  const setFile = file => {
    if (!file) return;
    if (!/^(image|video)\//.test(file.type)) { toast('Choisis une image ou une vidéo.', true); return; }
    if (file.size > 200 * 1024 * 1024) { toast('Fichier trop lourd (200 Mo maximum).', true); return; }
    data.file = file;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(file);
    const isVideo = file.type.startsWith('video/');
    const media = isVideo ? el(`<video src="${previewUrl}" controls muted playsinline></video>`) : el(`<img src="${previewUrl}" alt="Aperçu">`);
    zone.innerHTML = '';
    zone.append(media);
    const typeSel = $('#a-type', wrap);
    if (isVideo) typeSel.value = 'video';
    else if (typeSel.value === 'video') typeSel.value = 'static';
    const onDims = (w, h) => {
      const r = ratioOf(w, h);
      if (r) $('#a-ratio', wrap).value = r;
      detected.innerHTML = `<span>${esc(file.name || 'Capture collée')}</span><span>${w} × ${h}${r ? ` · ${esc(r)}` : ''}</span>`;
    };
    if (isVideo) media.addEventListener('loadedmetadata', () => onDims(media.videoWidth, media.videoHeight));
    else media.addEventListener('load', () => onDims(media.naturalWidth, media.naturalHeight));
  };

  zone.addEventListener('click', e => { if (e.target.tagName !== 'VIDEO') input.click(); });
  zone.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
  input.addEventListener('change', () => setFile(input.files[0]));
  zone.addEventListener('dragover', e => { e.preventDefault(); zone.classList.add('drag'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('drag'));
  zone.addEventListener('drop', e => { e.preventDefault(); zone.classList.remove('drag'); setFile(e.dataTransfer.files[0]); });
  wrap._onPaste = e => {
    const item = [...(e.clipboardData?.items || [])].find(i => i.kind === 'file' && /^(image|video)\//.test(i.type));
    if (item) { e.preventDefault(); setFile(item.getAsFile()); }
  };

  $('[data-rating]', wrap).append(ratingEl(0, v => { data.rating = v; }));
  $('[data-tags]', wrap).append(tagPicker([], ids => { data.tag_ids = ids; }));

  const close = () => { if (previewUrl) URL.revokeObjectURL(previewUrl); wrap.remove(); };
  wrap._close = close;
  $$('[data-close]', wrap).forEach(b => b.addEventListener('click', close));
  wrap.addEventListener('mousedown', e => { if (e.target === wrap) close(); });

  $('[data-save]', wrap).addEventListener('click', async e => {
    const btn = e.currentTarget;
    const url = $('#a-url', wrap).value.trim();
    if (!data.file && !url) { toast('Ajoute une capture, une vidéo ou au moins un lien.', true); return; }
    btn.disabled = true;
    btn.textContent = 'Enregistrement…';
    try {
      const body = {
        title: $('#a-title', wrap).value, advertiser: $('#a-adv', wrap).value,
        platform: $('#a-plat', wrap).value, country: $('#a-country', wrap).value,
        media_type: $('#a-type', wrap).value, ratio: $('#a-ratio', wrap).value,
        source_url: url, notes: $('#a-notes', wrap).value, rating: data.rating, tag_ids: data.tag_ids,
        folder_id: $('#a-folder', wrap).value || null,
      };
      if (data.file) body.file = { name: data.file.name || 'capture.png', mime: data.file.type, data: await readAsBase64(data.file) };
      await api('/favorites', { method: 'POST', body });
      close();
      toast('Pub enregistrée dans ta bibliothèque');
      state.tags = await api('/tags');
      await loadFolders();
      route();
    } catch (err) {
      toast(err.message, true);
      btn.disabled = false;
      btn.textContent = 'Enregistrer';
    }
  });

  if (initialFile) setFile(initialFile);
  if (preset.url) $('#a-url', wrap).value = preset.url;
  if (preset.mediaType && !initialFile) $('#a-type', wrap).value = preset.mediaType;
  if (preset.ratio && !initialFile) $('#a-ratio', wrap).value = preset.ratio;
  $('#a-url', wrap).focus();
}

// ---------- Pages ----------
async function renderHome(view) {
  view.innerHTML = '<div class="page-head"><div><h1>Bonjour</h1><p>Ta veille pub, en un coup d\'œil.</p></div></div><div id="home"></div>';
  let stats, recent;
  try { [stats, recent] = await Promise.all([api('/stats'), api('/favorites?limit=8')]); }
  catch (e) { $('#home').innerHTML = `<div class="empty"><p>${esc(e.message)}</p></div>`; return; }
  const home = $('#home');
  const vids = stats.by_type.video || 0, statics = stats.by_type.static || 0, caro = stats.by_type.carousel || 0;
  home.append(el(`
    <div class="stats">
      <div class="stat"><div class="num">${stats.total}</div><div class="lbl2">${stats.total > 1 ? 'pubs enregistrées' : 'pub enregistrée'}</div></div>
      <div class="stat"><div class="num">${vids}</div><div class="lbl2">${vids > 1 ? 'vidéos' : 'vidéo'}</div></div>
      <div class="stat"><div class="num">${statics + caro}</div><div class="lbl2">statiques et carrousels</div></div>
      <div class="stat"><div class="num">${stats.this_week}</div><div class="lbl2">${stats.this_week > 1 ? 'ajoutées' : 'ajoutée'} ces 7 derniers jours</div></div>
    </div>`));
  home.append(el('<section class="section" id="veille"></section>'));
  renderVeille();

  if (!stats.total) {
    home.append(el(`<div class="empty"><h2>Commence ta bibliothèque</h2><p>Ajoute une première pub qui t'inspire : une capture d'écran, une vidéo ou un simple lien. Tu peux aussi coller une capture avec Ctrl + V, n'importe où dans l'app.</p><button class="btn btn-primary" data-action="add">+ Ajouter une pub</button></div>`));
    return;
  }
  const recentSec = el('<section class="section"><div class="section-head"><h2>Derniers ajouts</h2><a href="#/bibliotheque" class="link-btn">Tout voir</a></div></section>');
  recentSec.append(gridEl(recent));
  home.append(recentSec);

  const tagsSec = el('<section class="section"><div class="section-head"><h2>Tags les plus utilisés (30 derniers jours)</h2><a href="#/tendances" class="link-btn">Tendances</a></div></section>');
  if (stats.top_tags.length) {
    const max = stats.top_tags[0].uses;
    const bars = el('<div class="bars"></div>');
    stats.top_tags.forEach(t => bars.append(el(`<div class="bar-row"><span>${esc(t.name)} <span class="muted">· ${esc(CAT_LABEL[t.category] || '')}</span></span><div class="bar-track"><div class="bar-fill" style="width:${(t.uses / max) * 100}%"></div></div><span class="n">${t.uses}</span></div>`)));
    tagsSec.append(bars);
  } else {
    tagsSec.append(el('<p class="muted">Ajoute des tags à tes pubs pour voir ce qui revient le plus.</p>'));
  }
  home.append(tagsSec);
}

async function renderLibrary(view) {
  view.innerHTML = `
    <div class="page-head">
      <div><h1>Bibliothèque</h1><p>Tes pubs enregistrées. Astuce : colle une capture ou un lien avec Ctrl + V pour l'ajouter.</p></div>
    </div>
    <div id="lib-quick"></div>
    <div class="lib-layout">
      <aside class="folder-panel" id="folders" aria-label="Dossiers"></aside>
      <div class="lib-main">
        <div id="folder-head"></div>
        <div class="filters" id="filters"></div>
        <div id="bulk"></div>
        <div class="result-count" id="count"></div>
        <div id="results"></div>
      </div>
    </div>`;
  state.selected = new Set();
  await loadFolders();
  buildFolderPanel();
  buildFolderHead();
  buildFilterBar($('#filters'));
  $('#lib-quick').append(quickBar({
    placeholder: 'Colle des liens (TikTok, YouTube, Instagram…) pour les ajouter, ou tape un mot pour chercher',
    showResults: false,
    onKeyword: kw => {
      state.filters.q = kw;
      const input = $('#filters .search input');
      if (input) input.value = kw;
      loadLibrary();
    },
    onAdded: () => { buildFolderPanel(); buildFolderHead(); loadLibrary(); },
  }));
  await loadLibrary();
}

// ---------- Dossiers ----------
const ICON_FOLDER = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';
const expanded = new Set(JSON.parse((() => { try { return localStorage.getItem('moodads.expanded') || '[]'; } catch { return '[]'; } })()));
const saveExpanded = () => { try { localStorage.setItem('moodads.expanded', JSON.stringify([...expanded])); } catch { /* rien */ } };

async function loadFolders() {
  try { state.folders = await api('/folders'); } catch (e) { state.folders = state.folders || { folders: [], unfiled: 0, total: 0 }; toast(e.message, true); }
  const f = state.filters.folder;
  if (typeof f === 'number' && !folderById(f)) { state.filters.folder = null; saveFilters(); }
}
const folderById = id => (state.folders?.folders || []).find(f => f.id === id);
const folderChildren = pid => (state.folders?.folders || []).filter(f => (f.parent_id ?? null) === pid);
function folderPath(id) {
  const path = [];
  let cur = folderById(id);
  while (cur) { path.unshift(cur); cur = cur.parent_id ? folderById(cur.parent_id) : null; }
  return path;
}
function folderOptions(selected, { exclude } = {}) {
  const out = [['', 'Non classée']];
  const walk = (pid, depth) => folderChildren(pid).forEach(f => {
    if (exclude && (f.id === exclude || folderPath(f.id).some(p => p.id === exclude))) return;
    out.push([String(f.id), `${'   '.repeat(depth)}${f.name}`]);
    walk(f.id, depth + 1);
  });
  walk(null, 0);
  return optionsHtml(out, selected == null ? '' : String(selected));
}

function openFolder(value) {
  state.filters.folder = value;
  saveFilters();
  state.selected = new Set();
  if (typeof value === 'number') folderPath(value).forEach(p => expanded.add(p.id));
  saveExpanded();
  buildFolderPanel(); buildFolderHead(); buildBulkBar(); loadLibrary();
}

async function refreshFolders() {
  await loadFolders();
  buildFolderPanel(); buildFolderHead();
}

async function newFolder(parentId = null) {
  const parent = parentId ? folderById(parentId) : null;
  const v = await formModal({ title: parent ? `Nouveau sous-dossier dans « ${parent.name} »` : 'Nouveau dossier', submit: 'Créer',
    fields: [{ name: 'name', label: 'Nom du dossier', placeholder: 'Ex. : Beauté, Client Glowlab, Hooks UGC' }] });
  if (!v) return;
  try {
    const f = await api('/folders', { method: 'POST', body: { name: v.name, parent_id: parentId } });
    if (parentId) expanded.add(parentId);
    await loadFolders();
    openFolder(f.id);
    toast('Dossier créé. Glisse des pubs dessus pour les y ranger.');
  } catch (e) { toast(e.message, true); }
}

async function moveToFolder(ids, folderId) {
  try {
    await api('/favorites/move', { method: 'POST', body: { ids, folder_id: folderId } });
    const name = folderId ? folderById(folderId)?.name : 'Non classées';
    toast(`${ids.length} pub${ids.length > 1 ? 's' : ''} déplacée${ids.length > 1 ? 's' : ''} vers « ${name} »`);
    state.selected = new Set();
    await refreshFolders(); buildBulkBar(); loadLibrary();
  } catch (e) { toast(e.message, true); }
}

async function moveFolder(folderId, parentId) {
  if (folderId === parentId) return;
  try {
    await api(`/folders/${folderId}`, { method: 'PATCH', body: { parent_id: parentId } });
    if (parentId) expanded.add(parentId);
    saveExpanded();
    await refreshFolders();
  } catch (e) { toast(e.message, true); }
}

/** Rend un élément cible de dépôt (pubs ou dossiers glissés). */
function makeDropTarget(node, folderId) {
  node.addEventListener('dragover', e => {
    const types = [...e.dataTransfer.types];
    if (!types.includes('text/moodads-ids') && !types.includes('text/moodads-folder')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    node.classList.add('drop');
  });
  node.addEventListener('dragleave', () => node.classList.remove('drop'));
  node.addEventListener('drop', e => {
    e.preventDefault();
    node.classList.remove('drop');
    const ids = e.dataTransfer.getData('text/moodads-ids');
    const folder = e.dataTransfer.getData('text/moodads-folder');
    if (ids) moveToFolder(ids.split(',').map(Number), folderId);
    else if (folder) moveFolder(Number(folder), folderId);
  });
}

function folderMenu(anchor, folder) {
  const box = el(`<div class="menu">
    <button type="button" data-a="sub">${ICON_FOLDER} Nouveau sous-dossier</button>
    <button type="button" data-a="rename">Renommer</button>
    <button type="button" data-a="pdf">Exporter en PDF</button>
    <button type="button" data-a="up"${folder.parent_id ? '' : ' hidden'}>Remonter au premier niveau</button>
    <button type="button" data-a="del" class="danger">Supprimer le dossier</button></div>`);
  $('[data-a=sub]', box).addEventListener('click', () => { closePopover(); newFolder(folder.id); });
  $('[data-a=up]', box).addEventListener('click', () => { closePopover(); moveFolder(folder.id, null); });
  $('[data-a=pdf]', box).addEventListener('click', () => { closePopover(); exportFolder(folder); });
  $('[data-a=rename]', box).addEventListener('click', async () => {
    closePopover();
    const v = await formModal({ title: 'Renommer le dossier', submit: 'Enregistrer', fields: [{ name: 'name', label: 'Nom', value: folder.name }] });
    if (!v) return;
    try { await api(`/folders/${folder.id}`, { method: 'PATCH', body: { name: v.name } }); await refreshFolders(); }
    catch (e) { toast(e.message, true); }
  });
  $('[data-a=del]', box).addEventListener('click', async () => {
    closePopover();
    const where = folder.parent_id ? `dans « ${folderById(folder.parent_id)?.name} »` : 'dans « Non classées »';
    if (!confirm(`Supprimer le dossier « ${folder.name} » ? Ses pubs et sous-dossiers seront déplacés ${where}. Aucune pub n'est supprimée.`)) return;
    try {
      await api(`/folders/${folder.id}`, { method: 'DELETE' });
      if (state.filters.folder === folder.id) state.filters.folder = folder.parent_id || null;
      saveFilters();
      await refreshFolders(); loadLibrary();
      toast('Dossier supprimé');
    } catch (e) { toast(e.message, true); }
  });
  openPopover(anchor, box);
}

function buildFolderPanel() {
  const panel = $('#folders');
  if (!panel) return;
  const cur = state.filters.folder;
  const data = state.folders || { folders: [], unfiled: 0, total: 0 };
  panel.innerHTML = `<div class="fp-head"><span>Dossiers</span><button type="button" class="btn btn-ghost btn-sm" data-new aria-label="Nouveau dossier" title="Nouveau dossier">+</button></div>`;
  $('[data-new]', panel).addEventListener('click', () => newFolder(null));
  const item = (label, value, count, depth = 0, folder = null) => {
    const on = cur === value;
    const row = el(`<div class="fp-row${on ? ' on' : ''}"></div>`);
    const kids = folder ? folderChildren(folder.id) : [];
    const toggle = folder && kids.length
      ? `<span class="fp-toggle" data-toggle aria-hidden="true">${expanded.has(folder.id) ? '▾' : '▸'}</span>` : '<span class="fp-toggle"></span>';
    const btn = el(`<button type="button" class="fp-item" style="padding-left:${8 + depth * 14}px" aria-current="${on}" title="${esc(label)}">${toggle}${folder ? ICON_FOLDER : ''}<span class="fp-name">${esc(label)}</span><span class="fp-count">${count}</span></button>`);
    btn.addEventListener('click', e => {
      if (folder && e.target.closest('[data-toggle]')) {
        expanded.has(folder.id) ? expanded.delete(folder.id) : expanded.add(folder.id);
        saveExpanded(); buildFolderPanel(); return;
      }
      openFolder(value);
    });
    row.append(btn);
    if (value !== null) makeDropTarget(btn, value === 'none' ? null : value);
    if (folder) {
      btn.draggable = true;
      btn.addEventListener('dragstart', e => { e.dataTransfer.setData('text/moodads-folder', String(folder.id)); e.dataTransfer.effectAllowed = 'move'; });
      const more = el(`<button type="button" class="fp-more" aria-label="Actions du dossier ${esc(folder.name)}">⋯</button>`);
      more.addEventListener('click', () => folderMenu(more, folder));
      row.append(more);
    }
    return row;
  };
  panel.append(item('Toutes les pubs', null, data.total));
  panel.append(item('Non classées', 'none', data.unfiled));
  const tree = el('<div class="fp-tree"></div>');
  const walk = (pid, depth) => folderChildren(pid).forEach(f => {
    tree.append(item(f.name, f.id, f.total, depth, f));
    if (expanded.has(f.id)) walk(f.id, depth + 1);
  });
  walk(null, 0);
  if (!data.folders.length) tree.append(el('<p class="fp-hint">Crée des dossiers pour ranger tes pubs, puis glisse les pubs dessus.</p>'));
  panel.append(tree);
}

function buildFolderHead() {
  const head = $('#folder-head');
  if (!head) return;
  const cur = state.filters.folder;
  head.innerHTML = '';
  if (cur === null || cur === undefined) return;
  if (cur === 'none') { head.append(el('<div class="crumbs"><b>Non classées</b><span class="muted">Les pubs rangées dans aucun dossier.</span></div>')); return; }
  const path = folderPath(cur);
  const crumbs = el('<nav class="crumbs" aria-label="Chemin du dossier"></nav>');
  const root = el('<button type="button" class="link-btn">Toutes les pubs</button>');
  root.addEventListener('click', () => openFolder(null));
  crumbs.append(root);
  path.forEach((p, i) => {
    crumbs.append(el('<span class="sep">›</span>'));
    if (i === path.length - 1) crumbs.append(el(`<b>${esc(p.name)}</b>`));
    else { const b = el(`<button type="button" class="link-btn">${esc(p.name)}</button>`); b.addEventListener('click', () => openFolder(p.id)); crumbs.append(b); }
  });
  const actions = el('<span class="crumb-actions"></span>');
  const pdf = el('<button type="button" class="btn btn-sm">Exporter en PDF</button>');
  pdf.addEventListener('click', () => exportFolder(folderById(cur)));
  actions.append(pdf);
  const sub = el('<button type="button" class="btn btn-sm">+ Sous-dossier</button>');
  sub.addEventListener('click', () => newFolder(cur));
  const more = el('<button type="button" class="btn btn-sm" aria-label="Actions du dossier">⋯</button>');
  more.addEventListener('click', () => folderMenu(more, folderById(cur)));
  actions.append(sub, more);
  crumbs.append(actions);
  head.append(crumbs);
  const kids = folderChildren(cur);
  if (kids.length) {
    const tiles = el('<div class="folder-tiles"></div>');
    kids.forEach(k => {
      const t = el(`<button type="button" class="folder-tile">${ICON_FOLDER}<span>${esc(k.name)}</span><span class="fp-count">${k.total}</span></button>`);
      t.addEventListener('click', () => openFolder(k.id));
      makeDropTarget(t, k.id);
      tiles.append(t);
    });
    head.append(tiles);
  }
}

function buildBulkBar() {
  const bar = $('#bulk');
  if (!bar) return;
  const n = state.selected?.size || 0;
  bar.innerHTML = '';
  document.body.classList.toggle('selecting', n > 0);
  if (!n) return;
  const b = el(`<div class="bulk-bar"><b>${n} pub${n > 1 ? 's' : ''} sélectionnée${n > 1 ? 's' : ''}</b>
    <label class="bulk-move">Déplacer vers <select class="field">${folderOptions(null)}</select></label>
    <button type="button" class="btn btn-sm btn-primary" data-move>Déplacer</button>
    <button type="button" class="link-btn" data-all>Tout sélectionner</button>
    <button type="button" class="link-btn" data-clear>Annuler</button></div>`);
  $('[data-move]', b).addEventListener('click', () => {
    const v = $('select', b).value;
    moveToFolder([...state.selected], v ? Number(v) : null);
  });
  $('[data-all]', b).addEventListener('click', () => {
    $$('#results .card[data-id]').forEach(c => { state.selected.add(Number(c.dataset.id)); c.classList.add('selected'); });
    buildBulkBar();
  });
  $('[data-clear]', b).addEventListener('click', () => {
    state.selected.clear();
    $$('#results .card.selected').forEach(c => c.classList.remove('selected'));
    buildBulkBar();
  });
  bar.append(b);
}

/** Menu « Enregistrer dans… » : renvoie l'id du dossier choisi, null (Non classée) ou undefined (annulé). */
async function pickFolder(anchor, { current, title = 'Enregistrer dans…' } = {}) {
  if (!state.folders) await loadFolders();
  return new Promise(resolve => {
    let done = false;
    const finish = v => { if (done) return; done = true; closePopover(); resolve(v); };
    const box = el(`<div class="menu folder-pick" role="menu"><div class="group-title">${esc(title)}</div></div>`);
    const item = (label, value, depth) => {
      const b = el(`<button type="button" role="menuitem" style="padding-left:${10 + depth * 14}px">${value === null ? '' : ICON_FOLDER}<span>${esc(label)}</span>${current === value ? '<span class="check">✓</span>' : ''}</button>`);
      b.addEventListener('click', () => finish(value));
      box.append(b);
    };
    item('Non classée', null, 0);
    const walk = (pid, depth) => folderChildren(pid).forEach(f => { item(f.name, f.id, depth); walk(f.id, depth + 1); });
    walk(null, 0);
    const create = el('<button type="button" class="accent">+ Nouveau dossier…</button>');
    create.addEventListener('click', async () => {
      done = true;
      closePopover();
      const v = await formModal({ title: 'Nouveau dossier', submit: 'Créer et enregistrer', fields: [{ name: 'name', label: 'Nom du dossier' }] });
      if (!v) { resolve(undefined); return; }
      try {
        const f = await api('/folders', { method: 'POST', body: { name: v.name } });
        await loadFolders();
        resolve(f.id);
      } catch (e) { toast(e.message, true); resolve(undefined); }
    });
    box.append(create);
    openPopover(anchor, box);
    // Menu fermé sans choix (clic à côté, Échap) : on annule.
    const watch = setInterval(() => { if (!box.isConnected) { clearInterval(watch); finish(undefined); } }, 250);
  });
}

/** Bouton « + » : enregistrer (ou déplacer) dans un dossier choisi. */
function plusButton({ title = 'Enregistrer dans…', current, onPick }) {
  const b = el(`<button type="button" class="plus" aria-label="${esc(title)}" title="${esc(title)}">+</button>`);
  b.addEventListener('click', async e => {
    e.stopPropagation();
    const folderId = await pickFolder(b, { current: typeof current === 'function' ? current() : current, title });
    if (folderId === undefined) return;
    b.disabled = true; b.classList.add('busy');
    try { await onPick(folderId); } catch (err) { toast(err.message, true); }
    finally { b.disabled = false; b.classList.remove('busy'); }
  });
  return b;
}

/** Après un enregistrement depuis Explorer : range la pub dans le dossier choisi (même si elle existait déjà). */
async function placeInFolder(fav, folderId) {
  if ((fav.folder_id ?? null) !== folderId) await api('/favorites/move', { method: 'POST', body: { ids: [fav.id], folder_id: folderId } });
  await loadFolders();
  toast(`Enregistrée dans « ${folderId ? folderById(folderId)?.name || 'dossier' : 'Non classées'} »`);
}

function markHeart(heart) {
  if (!heart) return;
  heart.classList.add('on');
  heart.textContent = '♥';
  heart.setAttribute('aria-label', 'Déjà enregistrée');
}

function toggleSelect(card, id) {
  state.selected.has(id) ? state.selected.delete(id) : state.selected.add(id);
  card.classList.toggle('selected', state.selected.has(id));
  buildBulkBar();
}

/** Petite fenêtre de saisie. Renvoie les valeurs, ou null si annulée. */
function formModal({ title, fields, submit = 'OK' }) {
  return new Promise(resolve => {
    const wrap = el(`
      <div class="modal-wrap">
        <form class="modal modal-sm" role="dialog" aria-modal="true" aria-label="${esc(title)}">
          <div class="modal-head"><h2>${esc(title)}</h2></div>
          <div class="modal-form">${fields.map((f, i) => `<div><label class="lbl" for="fm-${i}">${esc(f.label)}</label><input id="fm-${i}" class="field" name="${esc(f.name)}" value="${esc(f.value || '')}" placeholder="${esc(f.placeholder || '')}"${i === 0 ? ' required' : ''} maxlength="80"></div>`).join('')}</div>
          <div class="modal-foot"><button type="button" class="btn" data-cancel>Annuler</button><button type="submit" class="btn btn-primary">${esc(submit)}</button></div>
        </form>
      </div>`);
    const done = v => { wrap.remove(); resolve(v); };
    wrap._close = () => done(null);
    $('[data-cancel]', wrap).addEventListener('click', () => done(null));
    wrap.addEventListener('mousedown', e => { if (e.target === wrap) done(null); });
    $('form', wrap).addEventListener('submit', e => {
      e.preventDefault();
      done(Object.fromEntries(fields.map(f => [f.name, $(`[name="${f.name}"]`, wrap).value.trim()])));
    });
    $('#modal-root').append(wrap);
    $('input', wrap).focus();
  });
}

/** Planche PDF d'un dossier (pour un client ou un projet). */
async function exportFolder(folder) {
  // La fenêtre s'ouvre tout de suite (avant le chargement) pour ne pas être bloquée par le navigateur.
  const win = window.open('', '_blank');
  if (!win) { toast('Autorise les fenêtres pop-up pour exporter.', true); return; }
  let favs;
  try { favs = await api(`/favorites?folder=${folder.id}`); } catch (e) { win.close(); toast(e.message, true); return; }
  if (!favs.length) { win.close(); toast('Ce dossier ne contient aucune pub (hors sous-dossiers).', true); return; }
  const col = { name: folder.name, client: folderPath(folder.id).slice(0, -1).map(p => p.name).join(' › ') };
  const origin = location.origin;
  const date = new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  const items = favs.map(f => {
    const media = !f.media_url ? `<div class="ph">${esc(domain(f.source_url) || 'Lien')}</div>`
      : (f.mime || '').startsWith('video/') ? `<video src="${origin}${f.media_url}#t=0.5" muted preload="auto"></video>`
        : `<img src="${origin}${f.media_url}" alt="">`;
    return `<figure>${media}<figcaption><b>${esc(f.title || f.advertiser || 'Sans titre')}</b>
      <span>${esc([f.advertiser && f.title ? f.advertiser : '', f.platform, f.country, TYPE_LABEL[f.media_type], f.ratio].filter(Boolean).join(' · '))}</span>
      ${f.tags.length ? `<span class="t">${f.tags.map(t => esc(t.name)).join(' · ')}</span>` : ''}
      ${f.source_url ? `<a href="${esc(f.source_url)}">${esc(domain(f.source_url))}</a>` : ''}</figcaption></figure>`;
  }).join('');
  win.document.write(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${esc(col.name)} · Moodads</title>
    <style>
      body{font:13px/1.4 "Segoe UI",system-ui,sans-serif;color:#1c1b1a;margin:32px}
      header{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #1c8f99;padding-bottom:12px;margin-bottom:20px}
      h1{margin:0;font-size:26px} header p{margin:4px 0 0;color:#6b6862}
      .grid{columns:3;column-gap:16px} figure{break-inside:avoid;margin:0 0 16px;border:1px solid #e4e2dd;border-radius:10px;overflow:hidden}
      img,video{display:block;width:100%;height:auto;background:#f0efec} .ph{aspect-ratio:4/5;display:grid;place-items:center;background:#f0efec;color:#9a968e}
      figcaption{padding:8px 10px;display:flex;flex-direction:column;gap:2px} figcaption span{color:#6b6862;font-size:11.5px}
      .t{color:#c2561a!important} a{color:#c2561a;font-size:11.5px}
      .bar{position:fixed;top:12px;right:12px} @media print{.bar{display:none} body{margin:12mm}}
    </style></head><body>
    <div class="bar"><button onclick="print()">Imprimer / PDF</button></div>
    <header><div><h1>${esc(col.name)}</h1><p>${col.client ? `${esc(col.client)} · ` : ''}${favs.length} pub${favs.length > 1 ? 's' : ''} · ${esc(date)}</p></div><p>Moodads</p></header>
    <div class="grid">${items}</div>
    <script>Promise.all([...document.images].map(i=>i.complete?0:new Promise(r=>{i.onload=i.onerror=r}))).then(()=>setTimeout(()=>print(),300));<\/script>
    </body></html>`);
  win.document.close();
}

function buildFilterBar(bar) {
  const f = state.filters;
  const changed = () => { saveFilters(); loadLibrary(); };

  const search = el(`<div class="search">${ICON.search}<input class="field" type="search" placeholder="Rechercher titre, annonceur, notes…" aria-label="Rechercher" value="${esc(f.q)}"></div>`);
  $('input', search).addEventListener('input', debounce(e => { f.q = e.target.value.trim(); loadLibrary(); }, 250));
  bar.append(search);

  TYPES.forEach(([v, l]) => {
    const c = el(`<button type="button" class="chip${f.type.includes(v) ? ' on' : ''}" aria-pressed="${f.type.includes(v)}">${esc(l)}</button>`);
    c.addEventListener('click', () => {
      f.type = f.type.includes(v) ? f.type.filter(x => x !== v) : [...f.type, v];
      c.classList.toggle('on'); c.setAttribute('aria-pressed', f.type.includes(v));
      changed();
    });
    bar.append(c);
  });
  bar.append(el('<span class="divider-v"></span>'));

  bar.append(multiChip({
    label: 'Pays', selected: f.country, searchable: true, shortcuts: ['FR', 'CH'],
    options: COUNTRIES.map(([c, n]) => ({ value: c, label: n, code: c })),
    summary: sel => `Pays : ${sel.slice(0, 3).join(', ')}${sel.length > 3 ? ` +${sel.length - 3}` : ''}`,
    onChange: v => { f.country = v; changed(); },
  }));
  bar.append(multiChip({
    label: 'Plateforme', selected: f.platform,
    options: PLATFORMS.map(p => ({ value: p, label: p })),
    onChange: v => { f.platform = v; changed(); },
  }));
  bar.append(multiChip({
    label: 'Ratio', selected: f.ratio,
    options: RATIOS.map(r => ({ value: r, label: r })),
    onChange: v => { f.ratio = v; changed(); },
  }));
  const validTags = f.tags.filter(id => tagById(Number(id)));
  f.tags = validTags;
  bar.append(multiChip({
    label: 'Tags', selected: f.tags.map(String), searchable: true,
    options: CATS.flatMap(([cat, catLabel]) => state.tags.filter(t => t.category === cat).map(t => ({ value: String(t.id), label: t.name, group: catLabel }))),
    onChange: v => { f.tags = v.map(Number); changed(); },
  }));

  const sort = el(`<select class="chip" aria-label="Trier">${optionsHtml([['recent', 'Plus récentes'], ['rating', 'Mieux notées'], ['oldest', 'Plus anciennes']], f.sort)}</select>`);
  sort.addEventListener('change', () => { f.sort = sort.value; changed(); });
  bar.append(sort);

  if (filtersActive()) bar.append(resetButton());
}

function resetButton() {
  const reset = el('<button type="button" class="link-btn" data-reset>Réinitialiser</button>');
  reset.addEventListener('click', () => {
    Object.assign(state.filters, { q: '', type: [], platform: [], country: [], ratio: [], tags: [] });
    saveFilters();
    route();
  });
  return reset;
}

let libraryReq = 0;
async function loadLibrary() {
  const f = state.filters;
  const qs = new URLSearchParams();
  if (f.q) qs.set('q', f.q);
  ['type', 'platform', 'country', 'ratio', 'tags'].forEach(k => { if (f[k].length) qs.set(k, f[k].join(',')); });
  if (f.folder !== null && f.folder !== undefined) qs.set('folder', f.folder);
  qs.set('sort', f.sort);
  const req = ++libraryReq;
  let favs;
  try { favs = await api(`/favorites?${qs}`); }
  catch (e) { $('#results').innerHTML = `<div class="empty"><p>${esc(e.message)}</p></div>`; return; }
  if (req !== libraryReq || !$('#results')) return;
  const results = $('#results');
  const count = $('#count');
  results.innerHTML = '';
  const resetBtn = $('#filters [data-reset]');
  if (filtersActive() && !resetBtn) $('#filters').append(resetButton());
  if (!filtersActive() && resetBtn) resetBtn.remove();

  if (!favs.length) {
    count.textContent = '';
    results.append(filtersActive()
      ? el('<div class="empty"><h2>Aucune pub ne correspond</h2><p>Essaie d\'enlever un filtre ou de chercher un autre mot.</p></div>')
      : typeof f.folder === 'number'
        ? el(`<div class="empty"><h2>Ce dossier est vide</h2><p>${folderChildren(f.folder).length ? 'Ses pubs sont dans les sous-dossiers ci-dessus. ' : ''}Glisse des pubs sur ce dossier dans la colonne de gauche, ou sélectionne-les puis « Déplacer vers ».</p></div>`)
      : f.folder === 'none'
        ? el('<div class="empty"><h2>Tout est rangé</h2><p>Aucune pub en dehors des dossiers.</p></div>')
      : el('<div class="empty"><h2>Ta bibliothèque est vide</h2><p>Ajoute une pub qui t\'inspire : une capture, une vidéo ou un lien. Tu peux aussi coller une capture avec Ctrl + V.</p><button class="btn btn-primary" data-action="add">+ Ajouter une pub</button></div>'));
    return;
  }
  count.textContent = `${favs.length} pub${favs.length > 1 ? 's' : ''} · glisse-les sur un dossier pour les ranger`;
  results.append(pagedGrid(favs, f => cardEl(f, { library: true })));
}

// ---------- Veille (accueil) ----------
function fmtAgo(iso) {
  if (!iso) return 'jamais';
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "à l'instant";
  if (mins < 60) return `il y a ${mins} min`;
  if (mins < 60 * 24) return `il y a ${Math.round(mins / 60)} h`;
  return `il y a ${Math.round(mins / 1440)} j`;
}

let veilleRunning = false;
async function renderVeille() {
  const box = $('#veille');
  if (!box) return;
  let watches, news;
  try { [watches, news] = await Promise.all([api('/watches'), api('/watches/news')]); }
  catch (e) { box.innerHTML = errorHtml('La veille n\'a pas pu être chargée', e.message); return; }
  if (!$('#veille')) return;
  const totalNew = watches.reduce((s, w) => s + w.new_count, 0);
  box.innerHTML = `
    <div class="section-head"><h2>Ta veille${totalNew ? ` <span class="pill">${totalNew} nouvelle${totalNew > 1 ? 's' : ''}</span>` : ''}</h2>
      ${watches.length ? `<button type="button" class="btn btn-sm" data-check-all${veilleRunning ? ' disabled' : ''}>${veilleRunning ? 'Vérification…' : 'Tout vérifier'}</button>` : ''}</div>
    ${watches.length ? `<div class="watch-list">${watches.map(w => `
      <div class="watch" data-w="${w.id}">
        <div><b>« ${esc(w.query)} »</b> <span class="muted">${esc(w.countries.join(', '))}${w.media !== 'all' ? ` · ${w.media === 'video' ? 'vidéos' : 'images'}` : ''}</span>
          <div class="muted small">${w.checking ? 'Vérification en cours…' : `Vérifiée ${esc(fmtAgo(w.last_checked))}`} · ${w.total} pubs suivies${w.last_error ? ` · <span class="err-text">${esc(w.last_error)}</span>` : ''}</div></div>
        <div class="watch-actions">${w.new_count ? `<span class="pill">${w.new_count} nouvelle${w.new_count > 1 ? 's' : ''}</span>` : ''}
          <button type="button" class="btn btn-sm" data-check="${w.id}"${w.checking || veilleRunning ? ' disabled' : ''}>Vérifier</button>
          <button type="button" class="btn btn-sm btn-ghost" data-del-watch="${w.id}" aria-label="Ne plus suivre « ${esc(w.query)} »">✕</button></div>
      </div>`).join('')}</div>`
    : `<div class="empty compact"><p>Suis une recherche pour voir ici les pubs lancées depuis ta dernière visite. Dans <a href="#/explorer">Explorer</a> → Meta, lance une recherche puis clique sur <b>★ Suivre cette recherche</b>. Moodads la revérifie à chaque lancement (toutes les 12 h au plus).</p></div>`}
    <div data-news></div>`;

  $$('[data-check]', box).forEach(b => b.addEventListener('click', () => checkWatches([Number(b.dataset.check)])));
  $('[data-check-all]', box)?.addEventListener('click', () => checkWatches(watches.map(w => w.id)));
  $$('[data-del-watch]', box).forEach(b => b.addEventListener('click', async () => {
    const w = watches.find(x => x.id === Number(b.dataset.delWatch));
    if (!confirm(`Ne plus suivre « ${w.query} » ?`)) return;
    try { await api(`/watches/${w.id}`, { method: 'DELETE' }); renderVeille(); } catch (e) { toast(e.message, true); }
  }));

  const newsBox = $('[data-news]', box);
  news.watches.forEach(w => {
    const sec = el(`<div class="news-block"><div class="section-head"><h3>Lancées récemment pour « ${esc(w.query)} » <span class="muted">${w.ads.length}</span></h3>
      <button type="button" class="link-btn">Marquer comme vu</button></div></div>`);
    $('button', sec).addEventListener('click', async () => {
      try { await api('/watches/seen', { method: 'POST', body: { watch_id: w.id } }); renderVeille(); } catch (e) { toast(e.message, true); }
    });
    const grid = el('<div class="grid"></div>');
    w.ads.forEach(a => grid.append(metaCard(a)));
    sec.append(grid);
    newsBox.append(sec);
  });
}

async function checkWatches(ids) {
  if (veilleRunning) return;
  veilleRunning = true;
  let found = 0, failed = 0;
  for (const [i, id] of ids.entries()) {
    const row = $(`[data-w="${id}"] .small`);
    if (row) row.textContent = `Vérification en cours… (${i + 1}/${ids.length}, 15 à 30 s)`;
    $$('[data-check], [data-check-all]').forEach(b => { b.disabled = true; });
    try { const w = await api(`/watches/${id}/check`, { method: 'POST', body: {} }); found += w.new_count; }
    catch (e) { failed++; toast(e.message, true); }
  }
  veilleRunning = false;
  toast(failed ? `Vérification terminée avec ${failed} erreur${failed > 1 ? 's' : ''}` : (found ? `${found} nouvelle${found > 1 ? 's' : ''} pub${found > 1 ? 's' : ''} à voir` : 'Aucune nouvelle pub pour l\'instant'));
  renderVeille();
}

async function followSearch(button) {
  const d = explore.results;
  if (!d) return;
  button.disabled = true;
  try {
    await api('/watches', { method: 'POST', body: { query: d.query, countries: d.countries, media: d.media, baseline_ids: d.ads.map(a => a.id) } });
    button.textContent = '★ Recherche suivie';
    toast('Recherche suivie : les nouvelles pubs s\'afficheront sur l\'accueil.');
  } catch (e) {
    button.disabled = false;
    toast(e.message, true);
  }
}

// ---------- Tendances ----------
function barsEl(items, { label = i => i.key, max } = {}) {
  if (!items.length) return el('<p class="muted">Pas encore assez de données.</p>');
  const top = max || Math.max(...items.map(i => i.count));
  const bars = el('<div class="bars"></div>');
  items.forEach(i => bars.append(el(`<div class="bar-row"><span title="${esc(label(i))}">${esc(label(i))}</span><div class="bar-track"><div class="bar-fill" style="width:${(i.count / top) * 100}%"></div></div><span class="n">${i.count}</span></div>`)));
  return bars;
}

const FORMAT_COLORS = { video: 'var(--accent)', static: 'var(--yellow)', carousel: 'var(--pink-strong)' };
function shareBar(items) {
  const total = items.reduce((s, i) => s + i.count, 0);
  if (!total) return '<p class="muted">Pas encore assez de données.</p>';
  return `<div class="share-bar" role="img" aria-label="${items.map(i => `${TYPE_LABEL[i.key] || i.key} ${Math.round(i.count / total * 100)} %`).join(', ')}">
    ${items.map(i => `<span style="width:${i.count / total * 100}%;background:${FORMAT_COLORS[i.key] || 'var(--text-3)'}"></span>`).join('')}</div>
    <div class="legend">${items.map(i => `<span><i style="background:${FORMAT_COLORS[i.key] || 'var(--text-3)'}"></i>${esc(TYPE_LABEL[i.key] || i.key)} <b>${Math.round(i.count / total * 100)} %</b> <span class="muted">(${i.count})</span></span>`).join('')}</div>`;
}

async function renderTrends(view) {
  const def = state.settings.default_countries || ['FR'];
  const choices = [...new Set(['', ...def, 'FR', 'CH'])];
  if (explore.trendCountry === undefined) explore.trendCountry = '';
  view.innerHTML = `
    <div class="page-head"><div><h1>Tendances</h1><p>Ce qui marche sur les 30 derniers jours, d'après les pubs que Moodads a observées et ta bibliothèque.</p></div></div>
    <div class="filters">${choices.map(c => `<button type="button" class="chip${explore.trendCountry === c ? ' on' : ''}" data-tc="${c}">${c ? esc(COUNTRY_NAME[c] || c) : 'Tous les pays'}</button>`).join('')}</div>
    <div id="trends-body">${loadingHtml('Calcul des tendances', '')}</div>`;
  $$('[data-tc]', view).forEach(b => b.addEventListener('click', () => { explore.trendCountry = b.dataset.tc; renderTrends(view); }));
  let d;
  try { d = await api(`/trends?country=${explore.trendCountry}`); }
  catch (e) { $('#trends-body').innerHTML = errorHtml('Les tendances n\'ont pas pu être calculées', e.message); return; }
  const body = $('#trends-body');
  if (!body) return;
  const o = d.observed, lib = d.library;
  body.innerHTML = '';

  const market = el(`<section class="section"><div class="section-head"><h2>Pubs Meta observées</h2></div></section>`);
  if (!o.total) {
    market.append(el(`<div class="empty compact"><p>Moodads n'a pas encore observé de pubs${explore.trendCountry ? ' dans ce pays' : ''} ces 30 derniers jours. Lance des recherches dans <a href="#/explorer">Explorer</a> ou suis-en quelques-unes : les tendances se construisent à partir de ce que tu explores.</p></div>`));
  } else {
    market.append(el(`<div class="stats">
      <div class="stat"><div class="num">${fmtNumber(o.total)}</div><div class="lbl2">pubs observées</div></div>
      <div class="stat"><div class="num">${fmtNumber(o.performing)}</div><div class="lbl2">performantes (${Math.round(o.performing / o.total * 100)} %)</div></div>
      <div class="stat"><div class="num">${o.median_days_perf} j</div><div class="lbl2">durée médiane des performantes</div></div>
    </div>`));
    market.append(el(`<div class="trend-grid">
      <div class="panel"><h3>Formats des pubs performantes</h3>${shareBar(o.formats_perf)}</div>
      <div class="panel"><h3>Formats de toutes les pubs observées</h3>${shareBar(o.formats_all)}</div>
    </div>`));
    const two = el('<div class="trend-grid"></div>');
    const adv = el('<div class="panel"><h3>Annonceurs avec le plus de pubs performantes</h3></div>');
    adv.append(barsEl(o.top_advertisers));
    const cta = el('<div class="panel"><h3>Boutons d\'action des pubs performantes</h3></div>');
    cta.append(barsEl(o.top_ctas));
    two.append(adv, cta);
    market.append(two);
    const two2 = el('<div class="trend-grid"></div>');
    const ang = el('<div class="panel"><h3>Angles des pubs performantes</h3></div>');
    ang.append(barsEl(o.top_angles));
    const hk = el('<div class="panel"><h3>Hooks des pubs performantes</h3></div>');
    hk.append(barsEl(o.top_hooks));
    two2.append(ang, hk);
    market.append(two2);
    market.append(el('<p class="muted small">Angles et hooks sont déduits automatiquement du texte des pubs (mots-clés comme « -30 % », « avis », « avant / après »…) : c\'est une indication, pas une mesure exacte.</p>'));
    if (o.long_runners.length) {
      const lr = el('<div class="section" style="margin-top:20px"><div class="section-head"><h3>Les pubs qui tournent depuis le plus longtemps</h3></div></div>');
      const grid = el('<div class="grid"></div>');
      o.long_runners.forEach(a => grid.append(metaCard(a)));
      lr.append(grid);
      market.append(lr);
    }
    market.append(el('<p class="muted small">Ces chiffres portent sur les pubs que tu as explorées ou suivies dans Moodads, pas sur tout le marché.</p>'));
  }
  body.append(market);

  const mine = el('<section class="section"><div class="section-head"><h2>Ta bibliothèque (30 derniers jours)</h2></div></section>');
  if (!lib.total) {
    mine.append(el('<div class="empty compact"><p>Aucune pub enregistrée ces 30 derniers jours.</p></div>'));
  } else {
    mine.append(el(`<div class="trend-grid"><div class="panel"><h3>Formats enregistrés</h3>${shareBar(lib.formats)}</div><div class="panel" data-ratios><h3>Ratios</h3></div></div>`));
    $('[data-ratios]', mine).append(barsEl(lib.ratios));
    const tagsGrid = el('<div class="trend-grid"></div>');
    CATS.forEach(([cat, label]) => {
      const p = el(`<div class="panel"><h3>${esc(label)}</h3></div>`);
      p.append(barsEl(lib.tags.filter(t => t.category === cat).slice(0, 5).map(t => ({ key: t.name, count: t.uses }))));
      tagsGrid.append(p);
    });
    mine.append(tagsGrid);
  }
  body.append(mine);
}

async function renderSettings(view) {
  const s = state.settings;
  view.innerHTML = `
    <div class="page-head"><div><h1>Paramètres</h1><p>Réglages de Moodads. Tout est enregistré sur ton PC.</p></div></div>
    <div class="settings">
      <section class="panel"><h2>Apparence</h2><p>Thème de l'interface.</p>
        <div class="seg" role="group" aria-label="Thème"><button type="button" data-theme-btn="light">Clair</button><button type="button" data-theme-btn="dark">Sombre</button></div>
      </section>
      <section class="panel"><h2>Pays par défaut</h2><p>Pays proposé quand tu ajoutes une pub, et utilisé par la recherche de pubs à partir de la phase 2.</p><div data-countries></div></section>
      <section class="panel"><h2>Score « performante »</h2><p>Une pub est marquée performante si elle tourne depuis assez longtemps, ou si l'annonceur en diffuse plusieurs variantes.</p>
        <div class="form-grid">
          <div><label class="lbl" for="s-days">Active depuis au moins (jours)</label><input id="s-days" class="field" type="number" min="1" max="365" data-perf="perf_min_days" value="${esc(s.perf_min_days ?? 30)}"></div>
          <div><label class="lbl" for="s-var">Ou au moins (variantes)</label><input id="s-var" class="field" type="number" min="1" max="50" data-perf="perf_min_variants" value="${esc(s.perf_min_variants ?? 3)}"></div>
        </div>
      </section>
      <section class="panel tag-admin"><h2>Tags</h2><p>Les étiquettes que tu poses sur tes pubs. Supprimer un tag le retire aussi des pubs qui l'ont.</p><div data-tag-admin></div></section>
      <section class="panel"><h2>Comptes (optionnels)</h2><p>Utilisés à partir de la phase 2. Sans compte, Moodads passera par les pages publiques quand c'est possible. Les clés restent sur ton PC.</p>
        <div class="form-grid">
          <div class="full"><label class="lbl" for="s-meta">Jeton Meta Ad Library</label><input id="s-meta" class="field" type="password" autocomplete="off" data-key="meta_token" value="${esc(s.meta_token || '')}"></div>
          <div><label class="lbl" for="s-pin">Jeton Pinterest</label><input id="s-pin" class="field" type="password" autocomplete="off" data-key="pinterest_token" value="${esc(s.pinterest_token || '')}"></div>
          <div><label class="lbl" for="s-yt">Clé YouTube Data API</label><input id="s-yt" class="field" type="password" autocomplete="off" data-key="youtube_key" value="${esc(s.youtube_key || '')}"></div>
        </div>
        <div style="margin-top:14px"><button type="button" class="btn" data-save-keys>Enregistrer les comptes</button></div>
      </section>
      <section class="panel"><h2>Sauvegarde</h2><p>Toute ta bibliothèque (base et fichiers) est dans ce dossier. Pour la sauvegarder ou changer de PC, copie simplement ce dossier.</p><div class="path">${esc(s.data_dir || '')}</div></section>
    </div>`;

  const paintTheme = () => $$('[data-theme-btn]', view).forEach(b => b.classList.toggle('on', b.dataset.themeBtn === (state.settings.theme || 'light')));
  $$('[data-theme-btn]', view).forEach(b => b.addEventListener('click', async () => {
    await saveSettings({ theme: b.dataset.themeBtn });
    applyTheme(); paintTheme();
  }));
  paintTheme();

  $('[data-countries]', view).append(multiChip({
    label: 'Choisir', selected: s.default_countries || [], searchable: true, shortcuts: ['FR', 'CH'],
    options: COUNTRIES.map(([c, n]) => ({ value: c, label: n, code: c })),
    summary: sel => sel.map(c => COUNTRY_NAME[c] || c).join(', '),
    onChange: v => saveSettings({ default_countries: v }),
  }));

  const renderTagAdmin = async () => {
    try { state.tags = await api('/tags'); } catch (e) { toast(e.message, true); return; }
    const box = $('[data-tag-admin]', view);
    box.innerHTML = '';
    CATS.forEach(([cat, label]) => {
      const group = el(`<div class="tag-group" style="margin-bottom:14px"><div class="lbl">${esc(label)}</div><div class="tag-chips"></div></div>`);
      const chips = $('.tag-chips', group);
      state.tags.filter(t => t.category === cat).forEach(t => {
        const c = el(`<span class="chip">${esc(t.name)}${t.uses ? ` <span class="uses">${t.uses}</span>` : ''}<button type="button" aria-label="Supprimer le tag ${esc(t.name)}">×</button></span>`);
        $('button', c).addEventListener('click', async () => {
          if (t.uses && !confirm(`Supprimer le tag « ${t.name} » ? Il sera retiré de ${t.uses} pub${t.uses > 1 ? 's' : ''}.`)) return;
          try { await api(`/tags/${t.id}`, { method: 'DELETE' }); renderTagAdmin(); } catch (e) { toast(e.message, true); }
        });
        chips.append(c);
      });
      const add = el(`<span class="tag-add"><input type="text" placeholder="+ nouveau" aria-label="Nouveau tag ${esc(label)}" maxlength="60"></span>`);
      $('input', add).addEventListener('keydown', async e => {
        if (e.key !== 'Enter' || !e.target.value.trim()) return;
        try { await api('/tags', { method: 'POST', body: { name: e.target.value.trim(), category: cat } }); await renderTagAdmin(); $$('.tag-add input', view)[CATS.findIndex(c => c[0] === cat)]?.focus(); }
        catch (err) { toast(err.message, true); }
      });
      chips.append(add);
      box.append(group);
    });
  };
  renderTagAdmin();

  $$('[data-perf]', view).forEach(input => input.addEventListener('change', async () => {
    const v = Math.max(1, parseInt(input.value, 10) || 1);
    input.value = v;
    if (await saveSettings({ [input.dataset.perf]: v })) toast('Seuil enregistré');
  }));

  $('[data-save-keys]', view).addEventListener('click', async () => {
    const patch = {};
    $$('[data-key]', view).forEach(i => { patch[i.dataset.key] = i.value.trim(); });
    if (await saveSettings(patch)) toast('Comptes enregistrés');
  });
}

async function saveSettings(patch) {
  try { state.settings = await api('/settings', { method: 'PUT', body: patch }); return true; }
  catch (e) { toast(e.message, true); return false; }
}

function applyTheme() {
  const theme = state.settings.theme || 'light';
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem('moodads.theme', theme); } catch { /* sans importance */ }
}

// ---------- Explorer (Meta Ad Library) ----------
const explore = loadExplore();

function loadExplore() {
  const base = { source: 'meta', q: '', countries: null, media: 'all', onlyPerf: false, types: [], sort: 'reach', results: null, loading: false, ttCountry: null, ttPeriod: '30' };
  try { return { ...base, ...JSON.parse(localStorage.getItem('moodads.explore') || '{}'), results: null, loading: false }; }
  catch { return base; }
}
function saveExplore() {
  try {
    const keep = ['source', 'q', 'countries', 'media', 'onlyPerf', 'types', 'sort', 'ttCountry', 'ttPeriod', 'ttSort', 'ttKwSort',
      'ttFilter', 'pinCountry', 'pinFilter', 'pinSort', 'pinKwSort', 'ytCountry', 'ytCat', 'ytFormat', 'ytSort', 'gDomain', 'gCountry', 'gPlatform'];
    localStorage.setItem('moodads.explore', JSON.stringify(Object.fromEntries(keep.map(k => [k, explore[k]]))));
  } catch { /* sans importance */ }
}
const SHORT_PLATFORM = { Facebook: 'FB', Instagram: 'IG', Messenger: 'Messenger', Audience_Network: 'Audience Network', Threads: 'Threads', Whatsapp: 'WhatsApp' };
const fmtNumber = n => Number(n).toLocaleString('fr-FR');
const fmtUnix = s => (s ? new Date(s * 1000).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) : '');

const SOURCES = [['meta', 'Meta', 'Les pubs actives sur Facebook et Instagram, par mot-clé ou par marque.'],
  ['tiktok', 'TikTok', 'Les Top Ads, hashtags et vidéos qui marchent sur TikTok, ouverts directement dans ton navigateur.'],
  ['pinterest', 'Pinterest', 'Les nouvelles épingles des comptes que tu suis, les mots-clés associés et les tendances de recherche Pinterest.'],
  ['youtube', 'YouTube', 'Les vidéos les plus populaires sur YouTube, par pays et par catégorie.'],
  ['google', 'Google', 'Les pubs Google (Search, Display, YouTube) d\'une marque, à partir de son site web.']];

function renderExplorer(view) {
  if (!explore.countries) explore.countries = [...(state.settings.default_countries || ['FR'])];
  const source = SOURCES.find(s => s[0] === explore.source) || SOURCES[0];
  view.innerHTML = `
    <div class="page-head"><div><h1>Explorer</h1><p>${esc(source[2])}</p></div></div>
    <div class="source-tabs" role="tablist" aria-label="Sources">
      ${SOURCES.map(([id, label]) => `<button type="button" class="tab${id === source[0] ? ' on' : ''}" role="tab" aria-selected="${id === source[0]}" data-source="${id}">${label}</button>`).join('')}
    </div>
    <div id="ex-body"></div>`;
  $$('[data-source]', view).forEach(b => b.addEventListener('click', () => {
    explore.source = b.dataset.source;
    saveExplore();
    renderExplorer(view);
  }));
  const body = $('#ex-body', view);
  ({ tiktok: renderTikTok, pinterest: renderPinterest, youtube: renderYouTube, google: renderGoogle }[source[0]] || renderMeta)(body);
}

// ---------- Explorer : composants communs aux sources ----------
function loadingHtml(title, detail) {
  return `<div class="status"><span class="spinner" aria-hidden="true"></span><div><b>${esc(title)}</b><span class="muted">${esc(detail)}</span></div></div>`;
}
function errorHtml(title, message) {
  return `<div class="status err"><div><b>${esc(title)}</b><span>${esc(message)}</span></div></div>`;
}
const fmtCompact = n => Intl.NumberFormat('fr-FR', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
const countrySelect = (id, selected, codes = COUNTRIES.map(c => c[0])) =>
  `<select id="${id}" class="field">${optionsHtml(codes.map(c => [c, COUNTRY_NAME[c] ? `${COUNTRY_NAME[c]} (${c})` : c]), selected)}</select>`;

/** Carte simple (YouTube, Google) avec bouton cœur. */
function simpleCard({ image, aspect, badges = [], title, sub, saved, onOpen, onSave }) {
  const card = el(`
    <article class="card" tabindex="0" aria-label="${esc(title)}">
      <div class="card-media">
        ${image ? `<img ${imgSrc(image)} alt="${esc(title)}" loading="lazy"${aspect ? ` style="aspect-ratio:${aspect};object-fit:cover"` : ''}>`
    : `<div class="placeholder"${aspect ? ` style="aspect-ratio:${aspect}"` : ''}>Aperçu disponible sur le site ↗</div>`}
        ${badges.map(([pos, html]) => `<span class="badge ${pos}">${html}</span>`).join('')}
      </div>
      <div class="card-body"><div class="card-title">${esc(title)}</div>${sub ? `<div class="card-sub">${sub}</div>` : ''}</div>
    </article>`);
  const heart = el(`<button type="button" class="heart${saved ? ' on' : ''}" aria-label="${saved ? 'Déjà enregistrée' : 'Enregistrer dans la bibliothèque'}">${saved ? '♥' : '♡'}</button>`);
  heart.addEventListener('click', async e => {
    e.stopPropagation();
    if (heart.classList.contains('on')) { toast('Déjà dans ta bibliothèque'); return; }
    heart.disabled = true; heart.classList.add('busy');
    try {
      const fav = await onSave(card);
      heart.classList.add('on'); heart.textContent = '♥';
      toast(fav.media_copied ? 'Enregistrée dans ta bibliothèque' : 'Enregistrée (lien seulement, sans visuel)');
    } catch (err) { toast(err.message, true); }
    finally { heart.disabled = false; heart.classList.remove('busy'); }
  });
  $('.card-media', card).append(heart, plusButton({
    onPick: async folderId => {
      const fav = await onSave(card, folderId);
      markHeart(heart);
      await placeInFolder(fav, folderId);
    },
  }));
  const img = $('img', card);
  if (img) img.addEventListener('error', () => imgFailed(img) && img.replaceWith(el('<div class="placeholder">Aperçu indisponible</div>')));
  card.addEventListener('click', onOpen);
  card.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); onOpen(); } });
  return card;
}

// ---------- Explorer : Pinterest ----------
const PIN_COUNTRIES = ['FR', 'CH', 'BE', 'LU', 'CA', 'DE', 'AT', 'IT', 'ES', 'PT', 'NL', 'GB', 'IE', 'SE', 'DK', 'NO', 'FI',
  'US', 'MX', 'BR', 'AR', 'CL', 'CO', 'AU', 'NZ', 'JP'];

function renderPinterest(view) {
  const def = (state.settings.default_countries || ['FR'])[0];
  if (!explore.pinCountry) explore.pinCountry = PIN_COUNTRIES.includes(def) ? def : 'FR';
  view.innerHTML = `
    <div data-pin-quick></div>
    <section class="section" id="pin-mood"></section>
    <h2 class="tt-sub">Tendances de recherche</h2>
    <div class="tt-controls">
      <div><label class="lbl" for="pin-country">Pays</label>${countrySelect('pin-country', explore.pinCountry, PIN_COUNTRIES)}</div>
      <a class="btn" href="https://trends.pinterest.com/?country=${esc(explore.pinCountry)}" target="_blank" rel="noopener noreferrer" data-pin-site>Ouvrir Pinterest Trends ↗</a>
    </div>
    <div id="pin-body"></div>`;
  $('#pin-country', view).addEventListener('change', e => {
    explore.pinCountry = e.target.value; explore.pinData = null; saveExplore(); renderPinterest(view);
  });
  const quick = quickBar({
    placeholder: 'Tape un mot-clé, ou colle des liens d\'épingles',
    country: () => explore.pinCountry,
    onKeyword: (kw, out) => pinKeyword(kw, out, quick),
  });
  $('[data-pin-quick]', view).append(quick);
  quick.after(el('<div id="pin-session"></div>'));
  renderPinSession(explore.pinSession || 'checking');
  if (!explore.pinSession) checkPinSession(false);
  renderPinMood($('#pin-mood', view));
  if (explore.pinData && explore.pinData.country === explore.pinCountry) showPinterest();
  else loadPinterest(false);
}

async function loadPinterest(refresh) {
  const box = $('#pin-body');
  if (!box) return;
  const country = explore.pinCountry;
  box.innerHTML = loadingHtml('Chargement des tendances Pinterest', `${COUNTRY_NAME[country] || country} · environ 10 secondes.`);
  try {
    explore.pinData = await api(`/pinterest/trends?country=${country}${refresh ? '&refresh=1' : ''}`);
    if (explore.pinCountry === country) showPinterest();
  } catch (e) {
    if ($('#pin-body')) $('#pin-body').innerHTML = errorHtml('Les tendances Pinterest n\'ont pas pu être chargées', e.message);
  }
}

// ---------- Pinterest : moodboard des comptes suivis (flux RSS officiels) ----------
// Suggestions vérifiées (comptes publics avec flux RSS), pas un classement en temps réel.
const PIN_SUGGESTIONS = ['pinterestfr', 'pinterest', 'sephorafrance', 'elle', 'marieclaire', 'maisonsdumonde', 'hm', 'glossier', 'anthropologie', 'westelm', 'freepeople'];
const pinFeeds = {};      // compte → { title, pins } ou { error }
const pinLoading = new Set();
const pinAccounts = () => state.settings.pinterest_accounts || [];
// Comptes lus pour l'affichage par défaut et la recherche par mot-clé : tes comptes + la sélection de départ.
const PIN_POOL_EXTRA = ['sephora', 'madewell'];
const pinPool = () => [...new Set([...pinAccounts(), ...PIN_SUGGESTIONS, ...PIN_POOL_EXTRA])];
const setPinAccounts = list => saveSettings({ pinterest_accounts: [...new Set(list)].slice(0, 30) });
const normTxt = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

function renderPinMood(box) {
  if (!box) return;
  const accounts = pinAccounts();
  const sugg = PIN_SUGGESTIONS.filter(s => !accounts.includes(s));
  const filter = accounts.includes(explore.pinFilter) ? explore.pinFilter : 'all';
  box.innerHTML = `
    <div class="section-head"><h2>Moodboard Pinterest</h2><span class="muted small">Les 25 dernières épingles des comptes et tableaux suivis (flux officiels Pinterest).</span></div>
    <div class="tt-accounts">
      ${accounts.map(a => `<span class="chip">${esc(a)}${pinFeeds[a]?.error ? ' <span class="err-text" title="' + esc(pinFeeds[a].error) + '">!</span>' : ''}<button type="button" data-rm="${esc(a)}" aria-label="Ne plus suivre ${esc(a)}">×</button></span>`).join('')}
      <form class="tag-add" data-add-acc><input type="text" placeholder="+ compte, tableau ou lien" aria-label="Ajouter un compte ou un tableau Pinterest" maxlength="160"></form>
    </div>
    ${sugg.length ? `<div class="tt-sugg"><span class="muted small">Suggestions (comptes publics connus, pas un classement en temps réel) :</span>
      ${sugg.map(s => `<button type="button" class="chip btn-sm" data-sugg="${esc(s)}">+ ${esc(s)}</button>`).join('')}</div>` : ''}
    ${accounts.length ? `<div class="filters">
      <button type="button" class="chip${filter === 'all' ? ' on' : ''}" data-f="all">Tous</button>
      ${accounts.map(a => `<button type="button" class="chip${filter === a ? ' on' : ''}" data-f="${esc(a)}">${esc(a)}</button>`).join('')}
      <button type="button" class="link-btn" data-reload>Actualiser</button>
    </div>` : ''}
    <div id="pin-grid"></div>`;
  $$('[data-rm]', box).forEach(b => b.addEventListener('click', async () => { await setPinAccounts(pinAccounts().filter(a => a !== b.dataset.rm)); renderPinMood(box); }));
  $$('[data-sugg]', box).forEach(b => b.addEventListener('click', async () => { await setPinAccounts([...pinAccounts(), b.dataset.sugg]); renderPinMood(box); }));
  $('[data-add-acc]', box).addEventListener('submit', async e => {
    e.preventDefault();
    let v = $('input', e.currentTarget).value.trim();
    const m = v.match(/pinterest\.[a-z.]+\/([^?#]+)/i);
    if (m) v = m[1];
    v = v.replace(/^@/, '').replace(/^\/+|\/+$/g, '').toLowerCase().split('/').slice(0, 2).join('/');
    if (!/^[a-z0-9_]{2,40}(\/[a-z0-9_-]{1,80})?$/.test(v)) { toast('Indique un compte (ex. sephorafrance) ou un tableau (compte/nom-du-tableau).', true); return; }
    await setPinAccounts([...pinAccounts(), v]); explore.pinFilter = v; saveExplore(); renderPinMood(box);
  });
  $$('[data-f]', box).forEach(b => b.addEventListener('click', () => { explore.pinFilter = b.dataset.f; saveExplore(); renderPinMood(box); }));
  $('[data-reload]', box)?.addEventListener('click', () => { accounts.forEach(a => delete pinFeeds[a]); loadPinFeeds(true); });
  if (!accounts.length) {
    $('#pin-grid', box).before(el('<p class="muted small">Tu ne suis encore aucun compte : voici les dernières épingles de la sélection de départ. Ajoute tes propres comptes ou tableaux pour personnaliser ce moodboard.</p>'));
  }
  renderPinGrid();
  loadPinFeeds(false, accounts.length ? accounts : PIN_SUGGESTIONS);
}

const pinPromises = {};
/** Charge les flux demandés ; attend aussi ceux déjà en cours de chargement. */
async function loadPinFeeds(refresh, list = pinAccounts()) {
  await Promise.all(list.map(a => {
    if (pinFeeds[a] && !refresh) return null;
    if (!pinPromises[a] || refresh) {
      pinPromises[a] = (async () => {
        pinLoading.add(a);
        renderPinGrid();
        try { pinFeeds[a] = await api(`/pinterest/feed?target=${encodeURIComponent(a)}${refresh ? '&refresh=1' : ''}`); }
        catch (e) { pinFeeds[a] = { error: e.message }; }
        pinLoading.delete(a);
        delete pinPromises[a];
        if (pinFeeds[a].error) renderPinMood($('#pin-mood')); else renderPinGrid();
      })();
    }
    return pinPromises[a];
  }));
}

function allPins(accounts) {
  const pins = [];
  accounts.forEach(a => pins.push(...(pinFeeds[a]?.pins || [])));
  return pins.sort((x, y) => (y.date || 0) - (x.date || 0));
}

function renderPinGrid() {
  const box = $('#pin-grid');
  if (!box) return;
  const accounts = pinAccounts().length ? pinAccounts() : PIN_SUGGESTIONS;
  const filter = accounts.includes(explore.pinFilter) ? explore.pinFilter : 'all';
  const shown = (filter === 'all' ? accounts : [filter]).filter(a => !pinFeeds[a]?.error);
  const loading = shown.filter(a => pinLoading.has(a) || !pinFeeds[a]);
  box.innerHTML = '';
  if (loading.length) box.append(el(loadingHtml('Chargement des épingles', `${loading.length} compte${loading.length > 1 ? 's' : ''} en cours…`)));
  const pins = sortBy(allPins(shown), explore.pinSort || 'recent');
  if (!pins.length) return;
  const bar = el('<div class="result-info"><span></span></div>');
  $('span', bar).innerHTML = `<b>${pins.length} épingles</b>`;
  bar.append(sortSelect([['recent', 'Plus récentes'], ['oldest', 'Plus anciennes']], explore.pinSort || 'recent',
    mode => { explore.pinSort = mode; saveExplore(); renderPinGrid(); }));
  box.append(bar, pinGridEl(pins));
}

function pinGridEl(pins) {
  return pagedGrid(pins, pinCard);
}

function pinCard(p) {
  const card = el(`
    <article class="card" tabindex="0" aria-label="${esc(p.title || 'Épingle')}">
      <div class="card-media">
        ${p.image ? `<img ${imgSrc(p.image)} alt="${esc(p.title)}" loading="lazy">` : '<div class="placeholder">Aperçu indisponible</div>'}
        <span class="badge tl">${esc(p.source)}</span>
        ${p.date ? `<span class="badge br">${esc(fmtAgo(new Date(p.date * 1000).toISOString()).replace('il y a ', ''))}</span>` : ''}
      </div>
      <div class="card-body"><div class="clamp-2">${esc(p.title || p.desc || 'Sans titre')}</div></div>
    </article>`);
  const heart = el(`<button type="button" class="heart${p.saved_id ? ' on' : ''}" aria-label="${p.saved_id ? 'Déjà enregistrée' : 'Enregistrer dans la bibliothèque'}">${p.saved_id ? '♥' : '♡'}</button>`);
  heart.addEventListener('click', e => { e.stopPropagation(); savePin(p, heart, card); });
  $('.card-media', card).append(heart, plusButton({
    onPick: async folderId => {
      const img = $('img', card);
      const fav = await api('/pinterest/save', { method: 'POST', body: {
        id: p.id, country: explore.pinCountry, folder_id: folderId,
        ratio: img && img.naturalWidth ? ratioOf(img.naturalWidth, img.naturalHeight) : '' } });
      p.saved_id = fav.id;
      markHeart(heart);
      await placeInFolder(fav, folderId);
    },
  }));
  $('img', card)?.addEventListener('error', e => imgFailed(e.target) && e.target.replaceWith(el('<div class="placeholder">Aperçu indisponible</div>')));
  const open = () => openPinDrawer(p);
  card.addEventListener('click', open);
  card.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); open(); } });
  return card;
}

async function savePin(p, button, scope) {
  if (p.saved_id) { toast('Déjà dans ta bibliothèque'); return; }
  button.disabled = true; button.classList.add('busy');
  const img = $('img', scope || document.body);
  try {
    const fav = await api('/pinterest/save', { method: 'POST', body: {
      id: p.id, country: explore.pinCountry, ratio: img && img.naturalWidth ? ratioOf(img.naturalWidth, img.naturalHeight) : '' } });
    p.saved_id = fav.id;
    button.classList.add('on');
    button.textContent = button.classList.contains('heart') ? '♥' : '♥ Dans ta bibliothèque';
    toast(fav.media_copied ? 'Épingle enregistrée dans ta bibliothèque' : 'Enregistrée (sans image)');
  } catch (e) { toast(e.message, true); }
  finally { button.disabled = false; button.classList.remove('busy'); }
}

function openPinDrawer(p) {
  closeDrawer();
  const overlay = el('<div class="overlay"></div>');
  const drawer = el(`
    <aside class="drawer" role="dialog" aria-modal="true" aria-label="Épingle">
      <div class="drawer-head"><h2>${esc(p.source)}</h2><button type="button" class="btn btn-ghost btn-sm" data-close aria-label="Fermer">✕</button></div>
      <div class="drawer-body">
        <div class="drawer-media">${p.image ? `<img ${imgSrc(p.image)} alt="">` : ''}</div>
        ${p.title ? `<div><div class="lbl">Titre</div><div>${esc(p.title)}</div></div>` : ''}
        ${p.desc && p.desc !== p.title ? `<div><div class="lbl">Description</div><div class="ad-text">${esc(p.desc)}</div></div>` : ''}
        ${p.date ? `<div class="muted small">Épinglée le ${esc(fmtDate(new Date(p.date * 1000).toISOString()))}</div>` : ''}
      </div>
      <div class="drawer-foot">
        <a class="btn btn-sm" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">Voir sur Pinterest ↗</a><span></span>
        <button type="button" class="btn btn-primary${p.saved_id ? ' on' : ''}" data-save>${p.saved_id ? '♥ Dans ta bibliothèque' : '♡ Enregistrer'}</button>
      </div>
    </aside>`);
  $('#drawer-root').append(overlay, drawer);
  $('[data-save]', drawer).addEventListener('click', e => savePin(p, e.currentTarget, drawer).then(renderPinGrid));
  overlay.addEventListener('click', closeDrawer);
  $('[data-close]', drawer).addEventListener('click', closeDrawer);
  drawer._close = closeDrawer;
}

// ---------- Pinterest : mode connecté (recherche complète) ----------
async function checkPinSession(refresh) {
  renderPinSession('checking');
  try { explore.pinSession = (await api(`/pinterest/session${refresh ? '?refresh=1' : ''}`)).state; }
  catch (e) { explore.pinSession = 'error'; toast(e.message, true); }
  renderPinSession(explore.pinSession);
}

function renderPinSession(stateName) {
  const box = $('#pin-session');
  if (!box) return;
  const risk = '<span class="muted small">Tu te connectes toi-même dans une fenêtre Pinterest dédiée à Moodads : ton mot de passe ne passe jamais par Moodads. Pinterest interdit la lecture automatique de son site ; Moodads limite le rythme (une recherche toutes les 20 s, résultats gardés 6 h), mais ton compte pourrait quand même être limité. Utilise de préférence un compte secondaire.</span>';
  const views = {
    checking: `<div class="session-panel">${'<span class="spinner" aria-hidden="true"></span>'}<span>Vérification de la connexion Pinterest…</span></div>`,
    none: `<div class="session-panel"><div><b>Recherche complète Pinterest</b> : connecte-toi pour voir toutes les épingles d'un mot-clé, pas seulement celles des comptes suivis.<br>${risk}</div><button type="button" class="btn btn-primary btn-sm" data-login>Se connecter à Pinterest</button></div>`,
    disconnected: `<div class="session-panel warn"><div><b>Pas connecté à Pinterest</b> (ou session expirée).<br>${risk}</div><button type="button" class="btn btn-primary btn-sm" data-login>Se connecter à Pinterest</button><button type="button" class="link-btn" data-logout>Effacer la session</button></div>`,
    login_open: `<div class="session-panel"><div><b>Une fenêtre Pinterest est ouverte.</b> Connecte-toi à ton compte, puis ferme cette fenêtre et clique sur « J'ai terminé ».</div><button type="button" class="btn btn-primary btn-sm" data-done>J'ai terminé</button></div>`,
    connected: `<div class="session-panel ok"><div><b>✓ Connecté à Pinterest</b> : un mot-clé dans la barre affiche maintenant tous les résultats Pinterest (une recherche toutes les 20 s au plus).</div><button type="button" class="link-btn" data-logout>Se déconnecter</button></div>`,
    error: '<div class="session-panel warn"><div>La connexion Pinterest n\'a pas pu être vérifiée.</div><button type="button" class="btn btn-sm" data-recheck>Réessayer</button></div>',
  };
  box.innerHTML = views[stateName] || views.none;
  $('[data-login]', box)?.addEventListener('click', async () => {
    try { explore.pinSession = (await api('/pinterest/login', { method: 'POST', body: {} })).state; renderPinSession(explore.pinSession); }
    catch (e) { toast(e.message, true); }
  });
  $('[data-done]', box)?.addEventListener('click', async () => {
    renderPinSession('checking');
    try { explore.pinSession = (await api('/pinterest/login/done', { method: 'POST', body: {} })).state; }
    catch (e) { explore.pinSession = 'error'; toast(e.message, true); }
    renderPinSession(explore.pinSession);
    if (explore.pinSession === 'connected') toast('Connecté à Pinterest');
    else if (explore.pinSession === 'disconnected') toast('La connexion n\'a pas abouti : réessaie.', true);
  });
  $('[data-logout]', box)?.addEventListener('click', async () => {
    if (!confirm('Effacer la session Pinterest de Moodads ? Tu devras te reconnecter pour la recherche complète.')) return;
    try { explore.pinSession = (await api('/pinterest/logout', { method: 'POST', body: {} })).state; renderPinSession(explore.pinSession); }
    catch (e) { toast(e.message, true); }
  });
  $('[data-recheck]', box)?.addEventListener('click', () => checkPinSession(true));
}

/** Mot-clé Pinterest : mots-clés associés + épingles des comptes suivis qui en parlent. */
async function pinKeyword(kw, out, quick) {
  const words = normTxt(kw).split(/\s+/).filter(w => w.length > 2);
  out.innerHTML = loadingHtml(`Recherche « ${kw} »`, `Lecture des épingles de ${pinPool().length} comptes Pinterest…`);
  await loadPinFeeds(false, pinPool());
  const matches = allPins(pinPool())
    .map(p => Object.assign(p, { score: words.filter(w => normTxt(`${p.title} ${p.desc}`).includes(w)).length }))
    .filter(p => p.score > 0);
  const q = encodeURIComponent(kw);
  out.innerHTML = `
    <div class="kw-actions">
      <span>« ${esc(kw)} » :</span>
      <a class="btn btn-sm" href="https://www.pinterest.com/search/pins/?q=${q}" target="_blank" rel="noopener noreferrer">Voir les épingles sur Pinterest ↗</a>
      <button type="button" class="btn btn-sm" data-kw-meta>Pubs Meta sur ce mot-clé</button>
      <span class="muted small">Sans connexion, Pinterest ne permet pas de chercher dans toutes ses épingles : Moodads cherche dans les dernières épingles des comptes lus (les tiens et la sélection de départ) et propose les mots-clés associés. Plus tu suis de comptes de ton thème, plus les résultats sont riches.</span>
    </div>
    <div data-rel>${loadingHtml('Mots-clés associés', 'Pinterest, environ 10 secondes.')}</div>
    <div data-full></div>
    <div data-matches></div>`;
  if (explore.pinSession === 'connected') {
    const full = $('[data-full]', out);
    full.innerHTML = loadingHtml(`Recherche Pinterest « ${kw} »`, 'Avec ta session Pinterest, 15 à 30 secondes.');
    api(`/pinterest/search?q=${q}`).then(r => {
      if (!full.isConnected) return;
      full.innerHTML = '';
      full.append(el(`<div class="result-info"><span><b>${r.pins.length} épingles Pinterest</b> pour « ${esc(kw)} »</span></div>`));
      full.append(pinGridEl(r.pins));
      full.append(el('<h3 class="tt-sub">Dans les comptes lus par Moodads</h3>'));
    }).catch(e => {
      if (!full.isConnected) return;
      full.innerHTML = errorHtml('La recherche Pinterest complète n\'a pas abouti', e.message);
      if (/plus connecté/.test(e.message)) { explore.pinSession = 'disconnected'; renderPinSession('disconnected'); }
    });
  }
  $('[data-kw-meta]', out).addEventListener('click', () => {
    explore.source = 'meta'; explore.q = kw; explore.countries = [explore.pinCountry]; explore.results = null; saveExplore();
    renderExplorer($('#view')); runSearch(false);
  });
  const m = $('[data-matches]', out);
  if (matches.length) {
    m.append(el(`<div class="result-info"><span><b>${matches.length} épingle${matches.length > 1 ? 's' : ''}</b> parlent de « ${esc(kw)} » (parmi les dernières épingles de ${pinPool().length} comptes)</span></div>`));
    const list = el('<div></div>');
    const draw = () => list.replaceChildren(pinGridEl(sortBy(matches, explore.pinKwSort || 'relevance')));
    $('.result-info', m)?.append(sortSelect([['relevance', 'Plus pertinentes'], ['recent', 'Plus récentes'], ['oldest', 'Plus anciennes']],
      explore.pinKwSort || 'relevance', mode => { explore.pinKwSort = mode; saveExplore(); draw(); }));
    m.append(list);
    draw();
  } else {
    m.append(el(`<p class="muted small">Aucune épingle récente des ${pinPool().length} comptes lus ne parle de « ${esc(kw)} ». Essaie un mot-clé associé ci-dessous, ou ajoute des comptes de ce thème au moodboard.</p>`));
  }
  try {
    const r = await api(`/pinterest/related?q=${q}`);
    const rel = $('[data-rel]', out);
    if (!rel) return;
    rel.innerHTML = r.related.length
      ? `<div class="tt-sugg"><span class="muted small">Mots-clés associés sur Pinterest :</span>${r.related.map(w => `<button type="button" class="chip btn-sm" data-w="${esc(w)}">${esc(w)}</button>`).join('')}</div>`
      : '';
    $$('[data-w]', rel).forEach(b => b.addEventListener('click', () => {
      const next = `${kw} ${b.dataset.w}`;
      const input = $('input[name=q]', quick);
      if (input) input.value = next;
      pinKeyword(next, out, quick);
    }));
  } catch (e) {
    const rel = $('[data-rel]', out);
    if (rel) rel.innerHTML = '';
  }
}

function changeClass(v) { return /^-/.test(v) ? 'down' : 'up'; }

function showPinterest() {
  const d = explore.pinData;
  const box = $('#pin-body');
  if (!box || !d) return;
  const pinSearch = k => `https://www.pinterest.com/search/pins/?q=${encodeURIComponent(k)}`;
  const fallback = d.fallback_us && d.country !== 'US';
  box.innerHTML = `
    ${fallback ? `<div class="status warn"><div><b>Pinterest ne publie pas de tendances pour ${esc(COUNTRY_NAME[d.country] || d.country)}</b><span>Sans compte, Pinterest affiche à la place les tendances des États-Unis, sans la liste des mots-clés. Pour un pays voisin, essaie la France ou l'Allemagne.</span></div></div>` : ''}
    ${d.featured.length ? `<section class="section"><div class="section-head"><h2>${esc(d.featured_title || 'Tendances à la une')}</h2></div>
      <div class="tag-chips">${d.featured.map(k => `<a class="chip" href="${pinSearch(k)}" target="_blank" rel="noopener noreferrer">${esc(k)} ↗</a>`).join('')}</div></section>` : ''}
    ${d.search.length ? `<section class="section"><div class="section-head"><h2>Mots-clés en forte hausse</h2><button type="button" class="link-btn" data-refresh>Actualiser</button></div>
      <div class="table-wrap"><table class="data-table">
        <thead><tr><th>Mot-clé</th><th>Semaine</th><th>Mois</th><th>Année</th><th><span class="sr-only">Actions</span></th></tr></thead>
        <tbody>${d.search.map((r, i) => `<tr>
          <td><b>${esc(r.keyword)}</b></td>
          <td class="${changeClass(r.weekly)}">${esc(r.weekly)}</td><td class="${changeClass(r.monthly)}">${esc(r.monthly)}</td><td class="${changeClass(r.yearly)}">${esc(r.yearly)}</td>
          <td class="actions"><a class="btn btn-sm" href="${pinSearch(r.keyword)}" target="_blank" rel="noopener noreferrer">Épingles ↗</a><button type="button" class="btn btn-sm" data-meta="${i}">Pubs Meta</button></td>
        </tr>`).join('')}</tbody>
      </table></div></section>` : ''}
    ${d.predicts.length ? `<section class="section"><div class="section-head"><h2>Pinterest Predicts</h2></div>
      <p class="muted" style="margin:-4px 0 10px;font-size:13px">Les tendances que Pinterest annonce pour les mois à venir.</p>
      <div class="tag-chips">${d.predicts.map(k => `<span class="chip">${esc(k)}</span>`).join('')}</div></section>` : ''}
    <p class="muted" style="font-size:13px">Sans compte Pinterest, seules ces tendances sont visibles. La liste complète, par catégorie et par audience, est sur <a href="https://trends.pinterest.com/?country=${esc(d.country)}" target="_blank" rel="noopener noreferrer">Pinterest Trends ↗</a> après connexion.</p>`;
  $('[data-refresh]', box)?.addEventListener('click', () => loadPinterest(true));
  $$('[data-meta]', box).forEach(b => b.addEventListener('click', () => {
    const kw = d.search[Number(b.dataset.meta)].keyword;
    explore.source = 'meta'; explore.q = kw; explore.countries = [d.country]; explore.results = null; saveExplore();
    renderExplorer($('#view'));
    runSearch(false);
  }));
}

// ---------- Explorer : YouTube ----------
function renderYouTube(view) {
  if (!explore.ytCountry) explore.ytCountry = (state.settings.default_countries || ['FR'])[0] || 'FR';
  if (!state.settings.youtube_key) {
    view.innerHTML = `
      <section class="panel">
        <h2>Une clé YouTube gratuite est nécessaire</h2>
        <p>YouTube a supprimé sa page publique « Tendances ». Pour lister les vidéos populaires par pays, Moodads utilise l'API officielle de YouTube, gratuite avec un compte Google.</p>
        <ol class="steps">
          <li>Ouvre la <a href="https://console.cloud.google.com/apis/library/youtube.googleapis.com" target="_blank" rel="noopener noreferrer">console Google Cloud ↗</a> et connecte-toi avec un compte Google.</li>
          <li>Crée un projet (nom au choix), puis clique sur <b>Activer</b> pour « YouTube Data API v3 ».</li>
          <li>Va dans <b>Identifiants</b>, puis <b>Créer des identifiants</b> → <b>Clé API</b>, et copie la clé.</li>
          <li>Colle-la dans <a href="#/parametres">Paramètres</a> → Comptes → Clé YouTube Data API.</li>
        </ol>
        <p class="muted" style="font-size:13px;margin-top:12px">Tu cherches les pubs YouTube d'une marque ? Elles sont dans l'onglet Google, sans clé : <button type="button" class="link-btn" data-go-google>ouvrir l'onglet Google (filtre YouTube)</button>.</p>
      </section>`;
    $('[data-go-google]', view).addEventListener('click', () => { explore.source = 'google'; explore.gPlatform = 'youtube'; saveExplore(); renderExplorer($('#view')); });
    return;
  }
  view.innerHTML = `
    <div class="tt-controls">
      <div><label class="lbl" for="yt-country">Pays</label>${countrySelect('yt-country', explore.ytCountry)}</div>
      <div><label class="lbl" for="yt-cat">Catégorie</label><select id="yt-cat" class="field"></select></div>
      <div class="chip-row" role="group" aria-label="Format">
        ${[['all', 'Tout'], ['short', 'Shorts'], ['long', 'Vidéos longues']].map(([v, l]) => `<button type="button" class="chip${(explore.ytFormat || 'all') === v ? ' on' : ''}" data-ytf="${v}">${l}</button>`).join('')}
      </div>
    </div>
    <div id="yt-body"></div>`;
  const cat = $('#yt-cat', view);
  cat.innerHTML = optionsHtml([['', 'Toutes catégories'], ['10', 'Musique'], ['17', 'Sport'], ['20', 'Jeux vidéo'], ['22', 'People & blogs'],
    ['23', 'Humour'], ['24', 'Divertissement'], ['26', 'Vie pratique & style'], ['28', 'Science & technologie']], explore.ytCat || '');
  $('#yt-country', view).addEventListener('change', e => { explore.ytCountry = e.target.value; explore.ytData = null; saveExplore(); loadYouTube(); });
  cat.addEventListener('change', e => { explore.ytCat = e.target.value; explore.ytData = null; saveExplore(); loadYouTube(); });
  $$('[data-ytf]', view).forEach(b => b.addEventListener('click', () => {
    explore.ytFormat = b.dataset.ytf; saveExplore();
    $$('[data-ytf]', view).forEach(x => x.classList.toggle('on', x === b));
    showYouTube();
  }));
  if (explore.ytData && explore.ytData.key === `${explore.ytCountry}|${explore.ytCat || ''}`) showYouTube();
  else loadYouTube();
}

async function loadYouTube() {
  const box = $('#yt-body');
  if (!box) return;
  const key = `${explore.ytCountry}|${explore.ytCat || ''}`;
  box.innerHTML = loadingHtml('Chargement des vidéos populaires', COUNTRY_NAME[explore.ytCountry] || explore.ytCountry);
  try {
    const data = await api(`/youtube/popular?country=${explore.ytCountry}&category=${explore.ytCat || ''}`);
    const now = Date.now() / 1000;
    data.videos.forEach((v, i) => Object.assign(v, { rank: i, date: now - v.days * 86400 }));
    explore.ytData = { ...data, key };
    showYouTube();
  } catch (e) {
    if ($('#yt-body')) $('#yt-body').innerHTML = errorHtml('Les vidéos YouTube n\'ont pas pu être chargées', e.message);
  }
}

function showYouTube() {
  const box = $('#yt-body');
  const d = explore.ytData;
  if (!box || !d) return;
  const f = explore.ytFormat || 'all';
  const mode = explore.ytSort || 'popular';
  let vids = d.videos.filter(v => f === 'all' || (f === 'short' ? v.short : !v.short));
  vids = mode === 'popular' ? [...vids].sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0)) : sortBy(vids, mode);
  box.innerHTML = '';
  if (!vids.length) { box.append(el('<div class="empty"><h2>Aucune vidéo</h2><p>Change de format, de catégorie ou de pays.</p></div>')); return; }
  const info = el(`<div class="result-info"><span><b>${vids.length} vidéos</b> populaires en ce moment</span></div>`);
  info.append(sortSelect([['popular', 'Classement YouTube'], ['recent', 'Plus récentes'], ['views', 'Plus vues']], mode,
    m => { explore.ytSort = m; saveExplore(); showYouTube(); }));
  box.append(info);
  box.append(pagedGrid(vids, v => simpleCard({
    image: v.thumbnail, aspect: '16 / 9', title: v.title,
    badges: [['tl', v.short ? 'Short' : `${ICON.play}Vidéo`], ['br', `${fmtCompact(v.views)} vues`]],
    sub: [v.channel, v.days === 0 ? "aujourd'hui" : `il y a ${v.days} j`].map(esc).join('<span class="dot"></span>'),
    saved: v.saved_id,
    onOpen: () => window.open(v.url, '_blank', 'noopener'),
    onSave: (card, folderId = null) => api('/external/save', { method: 'POST', body: {
      source: 'youtube', id: v.id, title: v.title, advertiser: v.channel, platform: 'YouTube', country: explore.ytCountry, folder_id: folderId,
      ratio: v.short ? '9:16' : '16:9', source_url: v.url, image_url: v.thumbnail,
      notes: `${fmtNumber(v.views)} vues, ${fmtNumber(v.likes)} j'aime, publiée il y a ${v.days} jours.`,
    } }),
  })));
}

// ---------- Explorer : Google Ads Transparency ----------
function renderGoogle(view) {
  if (!explore.gCountry) explore.gCountry = (state.settings.default_countries || ['FR'])[0] || 'FR';
  view.innerHTML = `
    <form class="explore-form" autocomplete="off" data-gform>
      <div class="search">${ICON.search}<input class="field" name="domain" placeholder="Site web de la marque (ex. : nike.com)" aria-label="Site web de la marque" value="${esc(explore.gDomain || '')}" required></div>
      ${countrySelect('g-country', explore.gCountry).replace('class="field"', 'class="chip" aria-label="Pays"')}
      <select class="chip" name="platform" aria-label="Plateforme">${optionsHtml([['all', 'Toutes les plateformes'], ['youtube', 'YouTube uniquement']], explore.gPlatform || 'all')}</select>
      <button type="submit" class="btn btn-primary">Rechercher</button>
    </form>
    <div id="g-body"></div>`;
  const form = $('[data-gform]', view);
  form.addEventListener('submit', e => {
    e.preventDefault();
    explore.gDomain = form.domain.value.trim();
    explore.gCountry = $('#g-country', view).value;
    explore.gPlatform = form.platform.value;
    saveExplore();
    loadGoogle({ domain: explore.gDomain });
  });
  if (explore.gData) showGoogle();
  else $('#g-body', view).innerHTML = `<div class="empty"><h2>Les pubs Google d'une marque</h2><p>Indique le site web de la marque (par exemple nike.com). Moodads affiche ses pubs Search, Display et YouTube publiées par Google. Choisis « YouTube uniquement » pour ne voir que ses pubs vidéo.</p><p class="muted small">Clique sur une pub pour ses dates, son nombre de diffusions et son audience. Ces deux derniers ne sont publiés par Google que pour les pays de l'Union européenne (pas pour la Suisse).</p></div>`;
}

async function loadGoogle({ domain, advertiser }) {
  const box = $('#g-body');
  if (!box || explore.gLoading) return;
  explore.gLoading = true;
  box.innerHTML = loadingHtml('Recherche sur Google Ads Transparency', 'Compte 20 à 60 secondes : Google charge les pubs une par une.');
  const qs = new URLSearchParams({ country: explore.gCountry, platform: explore.gPlatform || 'all' });
  if (advertiser) qs.set('advertiser', advertiser); else qs.set('domain', domain);
  try {
    const data = await api(`/google/search?${qs}`);
    if (advertiser && explore.gData) explore.gData = { ...explore.gData, ...data, advertisers: explore.gData.advertisers };
    else explore.gData = data;
    explore.gData.platform = explore.gPlatform || 'all';
    explore.gData.country = explore.gCountry;
    showGoogle();
  } catch (e) {
    if ($('#g-body')) $('#g-body').innerHTML = errorHtml('La recherche Google n\'a pas abouti', e.message);
  } finally {
    explore.gLoading = false;
  }
}

function showGoogle() {
  const box = $('#g-body');
  const d = explore.gData;
  if (!box || !d) return;
  const withImg = d.creatives.filter(c => c.image_url);
  const list = explore.gShowAll ? d.creatives : withImg;
  const isYt = d.platform === 'youtube';
  box.innerHTML = `
    ${(d.advertisers || []).length > 1 ? `<div class="filters"><span class="muted" style="font-size:13px">Annonceurs liés à ${esc(d.domain || '')} :</span>
      ${d.advertisers.slice(0, 8).map(a => `<button type="button" class="chip${a.id === d.advertiser.id ? ' on' : ''}" data-adv="${esc(a.id)}">${esc(a.name || a.id)}</button>`).join('')}</div>` : ''}
    <div class="result-info">
      <span><b>${esc(d.advertiser.name || 'Annonceur')}</b>${d.total_label ? ` · ${esc(d.total_label)} au total` : ''} · ${d.creatives.length} chargées, dont ${withImg.length} avec aperçu</span>
      <span><a class="link-btn" href="${esc(d.page_url)}" target="_blank" rel="noopener noreferrer">Voir sur Google ↗</a></span>
    </div>
    ${d.creatives.length > withImg.length ? `<div class="filters"><button type="button" class="chip${explore.gShowAll ? ' on' : ''}" data-all>Afficher aussi les ${d.creatives.length - withImg.length} pubs sans aperçu</button></div>` : ''}
    <div class="grid"></div>`;
  $$('[data-adv]', box).forEach(b => b.addEventListener('click', () => { if (b.dataset.adv !== d.advertiser.id) loadGoogle({ advertiser: b.dataset.adv }); }));
  $('[data-all]', box)?.addEventListener('click', () => { explore.gShowAll = !explore.gShowAll; showGoogle(); });
  const grid = $('.grid', box);
  if (!list.length) { grid.replaceWith(el('<div class="empty"><h2>Aucun aperçu disponible</h2><p>Affiche les pubs sans aperçu, ou ouvre la page sur Google.</p></div>')); return; }
  grid.replaceWith(pagedGrid(list, c => simpleCard({
    image: c.image_url, title: c.advertiser_name || d.advertiser.name,
    badges: [['tl', isYt ? 'Diffusée sur YouTube' : 'Google']],
    sub: 'Clique pour les dates, diffusions et audience', saved: c.saved_id,
    onOpen: () => openGoogleDrawer(c, d),
    onSave: (card, folderId = null) => {
      const img = $('img', card);
      return api('/external/save', { method: 'POST', body: {
        source: 'google', id: c.id, folder_id: folderId, title: `Pub Google · ${c.advertiser_name || d.advertiser.name}`, advertiser: c.advertiser_name || d.advertiser.name,
        platform: isYt ? 'YouTube' : 'Google', country: d.country, media_type: 'static',
        ratio: img && img.naturalWidth ? ratioOf(img.naturalWidth, img.naturalHeight) : '', source_url: c.url, image_url: c.image_url,
        notes: `Pub trouvée sur Google Ads Transparency (${d.domain || d.advertiser.name}).`,
      } });
    },
  })));
}

const googleDetails = {};  // id de la pub → infos détaillées déjà chargées

/** Fiche d'une pub Google : visuel, dates, durée, format, diffusions, audience, payeur. */
function openGoogleDrawer(c, d) {
  closeDrawer();
  const name = c.advertiser_name || d.advertiser.name;
  const overlay = el('<div class="overlay"></div>');
  const drawer = el(`
    <aside class="drawer" role="dialog" aria-modal="true" aria-label="Pub Google de ${esc(name)}">
      <div class="drawer-head"><h2>${esc(name)}</h2><button type="button" class="btn btn-ghost btn-sm" data-close aria-label="Fermer">✕</button></div>
      <div class="drawer-body">
        <div class="drawer-media">${c.image_url ? `<img ${imgSrc(c.image_url)} alt="">` : '<div class="placeholder">Aperçu disponible sur Google</div>'}</div>
        <div data-details>${loadingHtml('Chargement des infos de la pub', 'Google Ads Transparency, 10 à 20 secondes.')}</div>
      </div>
      <div class="drawer-foot">
        <a class="btn btn-sm" href="${esc(c.url)}" target="_blank" rel="noopener noreferrer">Voir sur Google ↗</a><span></span>
        <button type="button" class="btn btn-primary${c.saved_id ? ' on' : ''}" data-save>${c.saved_id ? '♥ Dans ta bibliothèque' : '♡ Enregistrer'}</button>
      </div>
    </aside>`);
  $('#drawer-root').append(overlay, drawer);
  overlay.addEventListener('click', closeDrawer);
  $('[data-close]', drawer).addEventListener('click', closeDrawer);
  drawer._close = closeDrawer;

  const show = info => {
    const box = $('[data-details]', drawer);
    if (!box) return;
    // Hors UE (ex. Suisse), Google ne publie ni diffusions, ni audience, ni date de première diffusion.
    const limited = !info.impressions && !info.audience.length && !info.first_shown;
    const nonEu = 'publié par Google seulement dans l\'UE';
    const aud = info.audience.length
      ? info.audience.map(a => `<span class="tag">${esc(a.category)} · ${esc(a.status)}</span>`).join(' ')
      : `<span class="muted">${limited ? nonEu : 'Non communiquée par Google'}</span>`;
    const period = info.first_shown
      ? `du ${esc(info.first_shown)} au ${esc(info.last_shown || '?')}`
      : `dernière diffusion le ${esc(info.last_shown || '?')} <span class="muted small">(début ${limited ? nonEu : 'non publié'})</span>`;
    box.innerHTML = `
      ${limited ? `<div class="status warn"><div><b>Infos limitées pour ${esc(info.location_served || COUNTRY_NAME[d.country] || d.country)}</b><span>Google ne publie les diffusions, l'audience et la date de début que pour les pubs diffusées dans l'Union européenne (règlement européen DSA). Relance la recherche sur un pays de l'UE, par exemple la France, pour les voir.</span></div></div>` : ''}
      ${info.performing ? `<div class="perf-note">★ Performante : ${info.days >= (state.settings.perf_min_days ?? 30) ? `diffusée pendant ${info.days} jours` : `${info.variants_count} variantes`}</div>` : ''}
      <dl class="info-list">
        <dt>Diffusion</dt><dd>${period}${info.days ? ` · <b>${info.days} jours</b>` : ''}${info.active ? ' · toujours active' : ''}</dd>
        <dt>Diffusions</dt><dd>${info.impressions ? `<b>${esc(info.impressions)}</b> <span class="muted small">(${esc(info.location_served || d.country)})</span>` : `<span class="muted">${limited ? nonEu : 'Non communiqué par Google'}</span>`}</dd>
        <dt>Format</dt><dd>${esc(info.format || '?')}${info.variants_count > 1 ? ` · ${info.variants_count} variantes` : ''}</dd>
        ${info.theme ? `<dt>Thème</dt><dd>${esc(info.theme)}</dd>` : ''}
        <dt>Audience</dt><dd>${aud}</dd>
        <dt>Annonceur</dt><dd>${esc(info.legal_name || name)}${info.advertiser_country ? ` (${esc(info.advertiser_country)})` : ''}${info.verified ? ' · identité vérifiée ✓' : ''}</dd>
        ${info.paid_by ? `<dt>Financée par</dt><dd>${esc(info.paid_by)}</dd>` : ''}
      </dl>
      ${info.impressions_period ? `<p class="muted small">${esc(info.impressions_period)} Google ne publie qu'une fourchette, pas le chiffre exact.</p>` : ''}`;
  };
  const save = $('[data-save]', drawer);
  save.addEventListener('click', async () => {
    if (c.saved_id) { toast('Déjà dans ta bibliothèque'); return; }
    save.disabled = true;
    const info = googleDetails[c.id];
    const img = $('.drawer-media img', drawer);
    try {
      const fav = await api('/external/save', { method: 'POST', body: {
        source: 'google', id: c.id, title: `Pub Google · ${name}`, advertiser: name,
        platform: d.platform === 'youtube' ? 'YouTube' : 'Google', country: d.country, media_type: 'static',
        ratio: img && img.naturalWidth ? ratioOf(img.naturalWidth, img.naturalHeight) : '', source_url: c.url, image_url: c.image_url,
        notes: info ? [`Diffusée du ${info.first_shown} au ${info.last_shown} (${info.days} jours).`, `Diffusions : ${info.impressions || 'non communiqué'}.`,
          `Format : ${info.format}${info.theme ? ` · thème : ${info.theme}` : ''}.`, info.paid_by ? `Financée par : ${info.paid_by}.` : ''].filter(Boolean).join('\n')
          : `Pub trouvée sur Google Ads Transparency (${d.domain || name}).`,
      } });
      c.saved_id = fav.id;
      save.classList.add('on'); save.textContent = '♥ Dans ta bibliothèque';
      toast('Enregistrée dans ta bibliothèque');
    } catch (e) { toast(e.message, true); }
    finally { save.disabled = false; }
  });

  if (googleDetails[c.id]) { show(googleDetails[c.id]); return; }
  api(`/google/creative?${new URLSearchParams({ advertiser: c.advertiser_id, creative: c.id, country: d.country })}`)
    .then(info => { googleDetails[c.id] = info; show(info); })
    .catch(e => { const box = $('[data-details]', drawer); if (box) box.innerHTML = errorHtml('Les infos de cette pub n\'ont pas pu être chargées', e.message); });
}

function renderMeta(view) {
  view.innerHTML = `
    <form class="explore-form" autocomplete="off">
      <div class="search">${ICON.search}<input class="field" name="q" type="search" placeholder="Mot-clé ou marque (ex. : sérum, Nike, sneakers)" aria-label="Mot-clé ou marque" value="${esc(explore.q)}" required minlength="2"></div>
      <span data-countries></span>
      <select class="chip" name="media" aria-label="Format">${optionsHtml([['all', 'Tous les formats'], ['video', 'Vidéos'], ['image', 'Images']], explore.media)}</select>
      <button type="submit" class="btn btn-primary">Rechercher</button>
    </form>
    <div id="ex-status"></div>
    <div class="filters" id="ex-filters"></div>
    <div id="ex-results"></div>`;

  $('[data-countries]', view).replaceWith(multiChip({
    label: 'Pays', selected: explore.countries, searchable: true, shortcuts: ['FR', 'CH'],
    options: COUNTRIES.map(([c, n]) => ({ value: c, label: n, code: c })),
    summary: sel => `Pays : ${sel.slice(0, 3).join(', ')}${sel.length > 3 ? ` +${sel.length - 3}` : ''}`,
    onChange: v => { explore.countries = v; saveExplore(); },
  }));

  const form = $('.explore-form', view);
  form.addEventListener('submit', e => { e.preventDefault(); runSearch(false); });
  form.media.addEventListener('change', () => { explore.media = form.media.value; saveExplore(); });

  if (explore.loading) showSearching();
  else if (explore.results) renderExploreResults();
  else showExploreIntro();
}

// ---------- Explorer : TikTok (mode assisté) ----------
// TikTok bloque la consultation automatique : Moodads ouvre les bonnes pages dans le
// navigateur de l'utilisateur, puis l'aide à enregistrer ce qu'il y trouve.
const TT_PERIODS = [['7', '7 derniers jours'], ['30', '30 derniers jours'], ['180', '180 derniers jours']];
const TT_LINKS = [
  {
    id: 'topads', title: 'Top Ads', desc: 'Les pubs TikTok les plus performantes, filtrables par secteur et objectif. Likes, CTR et budget relatifs affichés par TikTok.',
    url: (c, p) => `https://ads.tiktok.com/business/creativecenter/inspiration/topads/pc/en?period=${p}&region=${c}`,
  },
  {
    id: 'hashtags', title: 'Hashtags tendance', desc: 'Les hashtags qui montent, avec leurs vues et leur courbe. Pratique pour trouver un angle ou un thème du moment.',
    url: (c, p) => `https://ads.tiktok.com/creative/creativeCenter/trends/hashtag?period=${p === '180' ? '120' : p}&region=${c}`,
  },
  {
    id: 'videos', title: 'Vidéos tendance', desc: 'Les vidéos organiques qui cartonnent : formats, montages et hooks à reprendre dans tes pubs.',
    url: (c, p) => `https://ads.tiktok.com/creative/creativeCenter/trends/video?period=${p === '180' ? '30' : p}&region=${c}`,
  },
  {
    id: 'library', title: 'Bibliothèque de pubs TikTok', desc: 'Toutes les pubs diffusées dans l\'UE, recherche par annonceur ou mot-clé. Pays de l\'UE uniquement.',
    url: c => `https://library.tiktok.com/ads?region=${c}`,
  },
];

// ---------- Moodboard TikTok (lecteur officiel de profil) ----------
// Suggestions de départ : comptes connus pour leurs contenus, pas un classement en temps réel.
const TT_SUGGESTIONS = ['sephora', 'nike', 'duolingo', 'ryanair', 'gymshark', 'glossier', 'rarebeauty', 'zara', 'scrubdaddy', 'chipotle'];
const ttData = {};      // compte → { user, videos } ou { error }
const ttLoading = new Set();

function ttAccounts() { return state.settings.tiktok_accounts || []; }

async function setTtAccounts(list) {
  await saveSettings({ tiktok_accounts: [...new Set(list)].slice(0, 30) });
}

function renderTikTokMood(box) {
  if (!box) return;
  const accounts = ttAccounts();
  const sugg = TT_SUGGESTIONS.filter(s => !accounts.includes(s));
  const filter = accounts.includes(explore.ttFilter) ? explore.ttFilter : 'all';
  box.innerHTML = `
    <div class="section-head"><h2>Moodboard TikTok</h2><span class="muted small">Les 12 dernières vidéos de chaque compte suivi, via le lecteur officiel de profil TikTok.</span></div>
    <div class="tt-accounts">
      ${accounts.map(a => `<span class="chip">@${esc(a)}${ttData[a]?.error ? ' <span class="err-text" title="' + esc(ttData[a].error) + '">!</span>' : ''}<button type="button" data-rm="${esc(a)}" aria-label="Ne plus suivre @${esc(a)}">×</button></span>`).join('')}
      <form class="tag-add" data-add-acc><input type="text" placeholder="+ @compte ou lien de profil" aria-label="Ajouter un compte TikTok" maxlength="80"></form>
    </div>
    ${sugg.length ? `<div class="tt-sugg"><span class="muted small">Suggestions (comptes connus pour leurs contenus, pas un classement en temps réel) :</span>
      ${sugg.map(s => `<button type="button" class="chip btn-sm" data-sugg="${esc(s)}">+ @${esc(s)}</button>`).join('')}</div>` : ''}
    ${accounts.length ? `<div class="filters">
      <button type="button" class="chip${filter === 'all' ? ' on' : ''}" data-f="all">Tous les comptes</button>
      ${accounts.map(a => `<button type="button" class="chip${filter === a ? ' on' : ''}" data-f="${esc(a)}">@${esc(a)}</button>`).join('')}
      <select class="chip" data-sort aria-label="Trier">${optionsHtml([['recent', 'Plus récentes'], ['views', 'Plus vues'], ['oldest', 'Plus anciennes']], explore.ttSort || 'recent')}</select>
      <button type="button" class="link-btn" data-reload>Actualiser</button>
    </div>` : ''}
    <div id="tt-grid"></div>`;

  $$('[data-rm]', box).forEach(b => b.addEventListener('click', async () => {
    await setTtAccounts(ttAccounts().filter(a => a !== b.dataset.rm)); renderTikTokMood(box);
  }));
  $$('[data-sugg]', box).forEach(b => b.addEventListener('click', async () => {
    await setTtAccounts([...ttAccounts(), b.dataset.sugg]); renderTikTokMood(box);
  }));
  $('[data-add-acc]', box).addEventListener('submit', async e => {
    e.preventDefault();
    const raw = $('input', e.currentTarget).value.trim();
    const m = raw.match(/tiktok\.com\/@([\w.]+)/i);
    const handle = (m ? m[1] : raw).replace(/^@/, '').toLowerCase();
    if (!/^[a-z0-9._]{2,24}$/.test(handle)) { toast('Nom de compte invalide. Exemple : @sephora', true); return; }
    await setTtAccounts([...ttAccounts(), handle]); explore.ttFilter = handle; saveExplore(); renderTikTokMood(box);
  });
  $$('[data-f]', box).forEach(b => b.addEventListener('click', () => { explore.ttFilter = b.dataset.f; saveExplore(); renderTikTokMood(box); }));
  $('[data-sort]', box)?.addEventListener('change', e => { explore.ttSort = e.target.value; saveExplore(); renderTikTokGrid(); });
  $('[data-reload]', box)?.addEventListener('click', () => { accounts.forEach(a => delete ttData[a]); loadTikTokAccounts(true); });

  if (!accounts.length) {
    $('#tt-grid', box).innerHTML = '<div class="empty compact"><p>Ajoute des comptes TikTok à suivre (marques, concurrents, créateurs) : leurs dernières vidéos s\'afficheront ici, lisibles et enregistrables en un clic. Commence par une suggestion ci-dessus.</p></div>';
    return;
  }
  renderTikTokGrid();
  loadTikTokAccounts(false);
}

/** Mot-clé TikTok : vidéos des comptes du moodboard (ou de la sélection de départ) qui en parlent. */
// Comptes supplémentaires lus par « Charger plus » dans la recherche TikTok (marques connues pour leurs
// contenus ; un compte introuvable est simplement ignoré).
const TT_MORE_ACCOUNTS = ['fentybeauty', 'nyxcosmetics', 'elfcosmetics', 'maccosmetics', 'sephorafrance', 'loreal', 'garnier',
  'hm', 'adidas', 'puma', 'decathlon', 'redbull', 'netflix', 'starbucks', 'mcdonalds', 'samsung', 'lego', 'ikea'];

async function ttKeyword(kw, box) {
  const pool = [...(ttAccounts().length ? ttAccounts() : TT_SUGGESTIONS)];
  await loadTikTokAccounts(false, pool);
  if (!box.isConnected) return;
  const words = normTxt(kw.replace(/^#/, '')).split(/\s+/).filter(w => w.length > 2);
  const score = v => words.filter(w => normTxt(v.desc).includes(w)).length;
  const findIn = accounts => accounts.flatMap(a => ttData[a]?.videos || [])
    .map(v => Object.assign(v, { score: score(v) })).filter(v => v.score > 0);
  const matches = findIn(pool);
  const extra = [...new Set([...TT_SUGGESTIONS, ...TT_MORE_ACCOUNTS])].filter(a => !pool.includes(a));
  box.innerHTML = '';
  const info = el('<div class="result-info"><span></span></div>');
  info.append(sortSelect([['relevance', 'Plus pertinentes'], ['recent', 'Plus récentes'], ['views', 'Plus vues']],
    explore.ttKwSort || 'relevance', mode => { explore.ttKwSort = mode; saveExplore(); renderList(); }));
  const gridWrap = el('<div></div>');
  const paintInfo = () => {
    const n = matches.length, nb = `${pool.length} compte${pool.length > 1 ? 's' : ''}`;
    $('span', info).innerHTML = n
      ? `<b>${n} vidéo${n > 1 ? 's' : ''}</b> ${n > 1 ? 'parlent' : 'parle'} de « ${esc(kw)} » (parmi les 12 dernières de ${nb})`
      : `Aucune vidéo récente parmi ${nb} lu${pool.length > 1 ? 's' : ''} ne parle de « ${esc(kw)} » pour l'instant.`;
  };
  paintInfo();
  box.append(info, gridWrap);
  // « Charger plus » : quand tout est affiché, lit 4 comptes de plus et ajoute leurs vidéos qui correspondent.
  const loadMore = extra.length ? async () => {
    const batch = extra.splice(0, 4);
    if (!batch.length) return null;
    await loadTikTokAccounts(false, batch);
    pool.push(...batch.filter(a => !ttData[a]?.error));
    const fresh = sortBy(findIn(batch), explore.ttKwSort || 'relevance');
    matches.push(...fresh);
    paintInfo();
    if (!fresh.length && !extra.length) return null;
    return fresh;
  } : null;
  const renderList = () => gridWrap.replaceChildren(pagedGrid(sortBy(matches, explore.ttKwSort || 'relevance'), ttCard, {
    loadMoreLabel: 'Charger plus de vidéos TikTok (4 comptes de plus, ~30 s)', loadMore: extra.length ? loadMore : null,
  }));
  renderList();
}

const ttPromises = {};
function loadTikTokAccount(a, refresh) {
  if (!ttPromises[a] || refresh) {
    ttPromises[a] = (async () => {
      ttLoading.add(a);
      renderTikTokGrid();
      try { ttData[a] = await api(`/tiktok/creator?handle=${encodeURIComponent(a)}${refresh ? '&refresh=1' : ''}`); }
      catch (e) { ttData[a] = { error: e.message }; }
      ttLoading.delete(a);
      delete ttPromises[a];
      if (ttData[a].error) renderTikTokMood($('#tt-mood')); else renderTikTokGrid();
    })();
  }
  return ttPromises[a];
}

/** Charge les comptes demandés (2 à la fois) ; attend aussi ceux déjà en cours de chargement. */
async function loadTikTokAccounts(refresh, list = ttAccounts()) {
  const queue = list.filter(a => refresh || !ttData[a]);
  const worker = async () => {
    while (queue.length) await loadTikTokAccount(queue.shift(), refresh);
  };
  await Promise.all([worker(), worker()]);
}

function renderTikTokGrid() {
  const box = $('#tt-grid');
  if (!box) return;
  const accounts = ttAccounts();
  const filter = accounts.includes(explore.ttFilter) ? explore.ttFilter : 'all';
  const shown = filter === 'all' ? accounts : [filter];
  const videos = sortBy(shown.flatMap(a => ttData[a]?.videos || []), explore.ttSort || 'recent');
  const loading = shown.filter(a => ttLoading.has(a) || !ttData[a]);
  const errors = shown.filter(a => ttData[a]?.error);
  box.innerHTML = '';
  if (loading.length) box.append(el(loadingHtml('Chargement des comptes TikTok', `${loading.map(a => '@' + a).join(', ')} · environ 10 secondes par compte.`)));
  if (errors.length) box.append(el(`<div class="status warn"><div><b>Certains comptes n'ont pas pu être chargés</b>${errors.map(a => `<span>@${esc(a)} : ${esc(ttData[a].error)}</span>`).join('')}</div></div>`));
  if (!videos.length) return;
  box.append(pagedGrid(videos, ttCard));
}

function ttCard(v) {
  const aspect = v.width && v.height ? `${v.width} / ${v.height}` : '9 / 16';
  const card = el(`
    <article class="card" tabindex="0" aria-label="Vidéo de @${esc(v.handle)}">
      <div class="card-media">
        ${v.cover ? `<img ${imgSrc(v.cover)} alt="Vidéo de @${esc(v.handle)}" loading="lazy" style="aspect-ratio:${aspect};object-fit:cover">` : `<div class="placeholder" style="aspect-ratio:${aspect}">Aperçu indisponible</div>`}
        <span class="badge tl">${ICON.play}@${esc(v.handle)}</span>
        <span class="badge br">${fmtCompact(v.views)} vues</span>
      </div>
      <div class="card-body">${v.desc ? `<div class="clamp-2">${esc(v.desc)}</div>` : '<div class="muted small">Sans description</div>'}${v.date ? `<div class="card-sub">Publiée ${esc(agoFromUnix(v.date))}</div>` : ''}</div>
    </article>`);
  const heart = el(`<button type="button" class="heart${v.saved_id ? ' on' : ''}" aria-label="${v.saved_id ? 'Déjà enregistrée' : 'Enregistrer dans la bibliothèque'}">${v.saved_id ? '♥' : '♡'}</button>`);
  heart.addEventListener('click', e => { e.stopPropagation(); saveTikTok(v, heart); });
  $('.card-media', card).append(heart, plusButton({
    onPick: async folderId => {
      toast('Copie de la vidéo…');
      const fav = await api('/tiktok/save', { method: 'POST', body: { id: v.id, handle: v.handle, country: explore.ttCountry, folder_id: folderId } });
      v.saved_id = fav.id;
      markHeart(heart);
      await placeInFolder(fav, folderId);
    },
  }));
  $('img', card)?.addEventListener('error', e => imgFailed(e.target) && e.target.replaceWith(el('<div class="placeholder">Aperçu indisponible</div>')));
  if (v.play) {
    let video = null;
    card.addEventListener('mouseenter', () => {
      if (!video) {
        video = el('<video class="hover-video" muted loop playsinline preload="auto"></video>');
        video.src = v.play;
        $('.card-media', card).insertBefore(video, heart);
      }
      video.play().catch(() => {});
    });
    card.addEventListener('mouseleave', () => video?.pause());
  }
  const open = () => openTikTokDrawer(v);
  card.addEventListener('click', open);
  card.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); open(); } });
  return card;
}

async function saveTikTok(v, button) {
  if (v.saved_id) { toast('Déjà dans ta bibliothèque'); return; }
  button.disabled = true; button.classList.add('busy');
  try {
    const fav = await api('/tiktok/save', { method: 'POST', body: { id: v.id, handle: v.handle, country: explore.ttCountry } });
    v.saved_id = fav.id;
    button.classList.add('on');
    button.textContent = button.classList.contains('heart') ? '♥' : '♥ Dans ta bibliothèque';
    toast(fav.media_copied ? 'Vidéo enregistrée dans ta bibliothèque' : 'Enregistrée avec la couverture (la vidéo n\'a pas pu être copiée)');
  } catch (e) { toast(e.message, true); }
  finally { button.disabled = false; button.classList.remove('busy'); }
}

function openTikTokDrawer(v) {
  closeDrawer();
  const user = ttData[v.handle]?.user || {};
  const overlay = el('<div class="overlay"></div>');
  const drawer = el(`
    <aside class="drawer" role="dialog" aria-modal="true" aria-label="Vidéo de @${esc(v.handle)}">
      <div class="drawer-head"><h2>@${esc(v.handle)}</h2><button type="button" class="btn btn-ghost btn-sm" data-close aria-label="Fermer">✕</button></div>
      <div class="drawer-body">
        <div class="drawer-media">${v.play ? `<video src="${esc(v.play)}" poster="${esc(px(v.cover))}" controls autoplay playsinline></video>` : `<img ${imgSrc(v.cover)} alt="">`}</div>
        <div class="stat-tiles" data-stats>
          <div class="tile"><b>${fmtCompact(v.views)}</b><span>vues</span></div>
          <div class="tile loading"><b>…</b><span>j'aime</span></div>
          <div class="tile loading"><b>…</b><span>commentaires</span></div>
          <div class="tile loading"><b>…</b><span>partages</span></div>
        </div>
        <div data-stats-more class="muted small"><span class="spinner small" aria-hidden="true"></span> Chargement des j'aime, commentaires et partages (environ 10 secondes)…</div>
        <dl class="info-list">
          <dt>Compte</dt><dd>${esc(user.nickname || v.nickname || v.handle)} (@${esc(v.handle)})${user.verified ? ' ✓' : ''}</dd>
          ${user.followers ? `<dt>Abonnés</dt><dd>${fmtCompact(user.followers)}</dd>` : ''}
          <dt>Format</dt><dd data-format>${v.width && v.height ? `${v.width} × ${v.height}` : 'Vertical'}</dd>
        </dl>
        ${v.desc ? `<div><div class="lbl">Texte</div><div class="ad-text">${esc(v.desc)}</div></div>` : ''}
      </div>
      <div class="drawer-foot">
        <a class="btn btn-sm" href="${esc(v.url)}" target="_blank" rel="noopener noreferrer">Voir sur TikTok ↗</a>
        <span></span>
        <button type="button" class="btn btn-primary${v.saved_id ? ' on' : ''}" data-save>${v.saved_id ? '♥ Dans ta bibliothèque' : '♡ Enregistrer la vidéo'}</button>
      </div>
    </aside>`);
  $('#drawer-root').append(overlay, drawer);
  $('[data-save]', drawer).addEventListener('click', e => saveTikTok(v, e.currentTarget).then(renderTikTokGrid));
  const close = () => closeDrawer();
  overlay.addEventListener('click', close);
  $('[data-close]', drawer).addEventListener('click', close);
  drawer._close = close;

  const showStats = s => {
    const tiles = $('[data-stats]', drawer);
    if (!tiles) return;
    const fmtDur = sec => `${Math.floor(sec / 60)} min ${String(sec % 60).padStart(2, '0')}`;
    tiles.innerHTML = [
      [fmtCompact(v.views), 'vues'], [fmtCompact(s.likes), 'j\'aime'],
      [fmtCompact(s.comments), 'commentaires'], [fmtCompact(s.shares), 'partages'],
    ].map(([n, l]) => `<div class="tile"><b>${n}</b><span>${l}</span></div>`).join('');
    const eng = v.views ? ((s.likes + s.comments + s.shares) / v.views * 100) : null;
    $('[data-stats-more]', drawer).innerHTML = [
      eng !== null ? `<b>Taux d'engagement : ${eng.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %</b> (j'aime + commentaires + partages ÷ vues)` : '',
      s.duration ? `Durée : ${fmtDur(s.duration)}` : '',
      'Les achats et le chiffre d\'affaires ne sont pas publiés par TikTok.',
    ].filter(Boolean).join(' · ');
    v.stats = s;
  };
  if (v.stats) { showStats(v.stats); return; }
  api(`/tiktok/video?id=${encodeURIComponent(v.id)}`)
    .then(showStats)
    .catch(e => {
      const more = $('[data-stats-more]', drawer);
      if (more) more.textContent = `Statistiques indisponibles : ${e.message}`;
      $$('[data-stats] .tile.loading', drawer).forEach(t => t.remove());
    });
}

// ---------- Ajout rapide par liens (sans formulaire) ----------
const URL_RE = /https?:\/\/[^\s<>"']+/g;

async function quickAdd(text, { folderId = null, country } = {}) {
  const n = (text.match(URL_RE) || []).length;
  toast(`Ajout de ${n} lien${n > 1 ? 's' : ''} en cours…`);
  const data = await api('/quick-add', { method: 'POST', body: { text, folder_id: folderId, country } });
  const ok = data.results.filter(r => r.ok && !r.existed).length;
  const dup = data.results.filter(r => r.existed).length;
  const ko = data.results.filter(r => !r.ok);
  toast([ok ? `${ok} pub${ok > 1 ? 's' : ''} ajoutée${ok > 1 ? 's' : ''}` : '', dup ? `${dup} déjà dans ta bibliothèque` : '',
    ko.length ? `${ko.length} lien${ko.length > 1 ? 's' : ''} en erreur` : ''].filter(Boolean).join(' · ') || 'Rien à ajouter', ko.length > 0 && !ok);
  state.tags = await api('/tags');
  await loadFolders();
  return data.results;
}

/** Barre unique : des liens → ajout automatique ; un mot-clé → recherche. */
function quickBar({ placeholder, onKeyword, country, showFolder = true, onAdded, showResults = true }) {
  const bar = el(`
    <form class="quick-bar" autocomplete="off">
      <div class="search grow">${ICON.search}<input class="field" name="q" placeholder="${esc(placeholder)}" aria-label="${esc(placeholder)}"></div>
      ${showFolder ? `<label class="quick-folder">Ranger dans <select class="field" name="folder">${folderOptions(typeof state.filters.folder === 'number' ? state.filters.folder : null)}</select></label>` : ''}
      <button type="submit" class="btn btn-primary">Ajouter / chercher</button>
    </form>
    `);
  const out = el('<div class="quick-results"></div>');
  const wrap = el('<div></div>');
  wrap.append(bar, out);
  bar.addEventListener('submit', async e => {
    e.preventDefault();
    const text = bar.q.value.trim();
    if (!text) return;
    if (!URL_RE.test(text)) { URL_RE.lastIndex = 0; onKeyword?.(text, out); return; }
    URL_RE.lastIndex = 0;
    const btn = $('button[type=submit]', bar);
    btn.disabled = true; btn.textContent = 'Ajout…';
    out.innerHTML = loadingHtml('Ajout automatique', 'Récupération du titre, de l\'auteur et de la miniature, puis tags automatiques.');
    try {
      const results = await quickAdd(text, { folderId: bar.folder?.value ? Number(bar.folder.value) : null, country: country?.() });
      bar.q.value = '';
      out.innerHTML = '';
      const errs = results.filter(r => !r.ok);
      if (errs.length) out.append(el(`<div class="status warn"><div><b>${errs.length} lien${errs.length > 1 ? 's' : ''} non ajouté${errs.length > 1 ? 's' : ''}</b>${errs.map(r => `<span>${esc(r.url)} : ${esc(r.error)}</span>`).join('')}</div></div>`));
      const favs = results.filter(r => r.ok).map(r => r.favorite);
      onAdded?.(favs);
      if (favs.length && showResults) {
        out.append(el(`<div class="result-info"><span><b>${favs.length} pub${favs.length > 1 ? 's' : ''}</b> dans ta bibliothèque (tags ajoutés automatiquement, modifiables dans la fiche)</span><a class="link-btn" href="#/bibliotheque">Voir la bibliothèque</a></div>`));
        out.append(gridEl(favs));
      }
    } catch (err) {
      out.innerHTML = errorHtml('L\'ajout n\'a pas abouti', err.message);
    } finally {
      btn.disabled = false; btn.textContent = 'Ajouter / chercher';
    }
  });
  return wrap;
}

async function renderTikTok(view) {
  if (!explore.ttCountry) explore.ttCountry = (state.settings.default_countries || ['FR'])[0] || 'FR';
  if (!state.folders) await loadFolders();
  view.innerHTML = `
    <div data-quick></div>
    <section class="section" id="tt-mood"></section>
    <h2 class="tt-sub">Explorer sur TikTok</h2>
    <div class="tt-controls">
      <div><label class="lbl" for="tt-country">Pays</label><select id="tt-country" class="field">${optionsHtml(COUNTRIES.map(([c, n]) => [c, `${n} (${c})`]), explore.ttCountry)}</select></div>
      <div><label class="lbl" for="tt-period">Période</label><select id="tt-period" class="field">${optionsHtml(TT_PERIODS, explore.ttPeriod)}</select></div>
      <button type="button" class="btn btn-primary" data-tt-add>+ Ajouter une pub TikTok</button>
    </div>
    <p class="muted tt-note">TikTok ne propose pas toutes les régions : si un pays manque (la Suisse, par exemple), la page s'ouvre sur les États-Unis. Les pages s'ouvrent dans ton navigateur habituel.</p>
    <div class="tt-grid">
      ${TT_LINKS.map(l => `<a class="tt-card" data-tt="${l.id}" target="_blank" rel="noopener noreferrer"><b>${esc(l.title)} <span aria-hidden="true">↗</span></b><span>${esc(l.desc)}</span></a>`).join('')}
    </div>
    <section class="panel tt-howto">
      <h2>Garder une pub TikTok dans ta bibliothèque</h2>
      <ol>
        <li>Ouvre <b>Top Ads</b> et repère une pub qui t'inspire.</li>
        <li>Copie son lien, ou fais une capture avec <kbd>Windows</kbd> + <kbd>Maj</kbd> + <kbd>S</kbd>.</li>
        <li>Reviens ici et colle le ou les liens dans la barre en haut (ou <kbd>Ctrl</kbd> + <kbd>V</kbd> n'importe où) : titre, créateur, miniature, ratio et tags sont remplis automatiquement.</li>
        <li>Pour garder la vidéo complète, télécharge-la depuis TikTok puis ajoute le fichier dans la fiche de la pub.</li>
      </ol>
    </section>`;

  const paintLinks = () => {
    $$('[data-tt]', view).forEach(a => {
      const link = TT_LINKS.find(l => l.id === a.dataset.tt);
      a.href = link.url(explore.ttCountry, explore.ttPeriod);
    });
  };
  $('#tt-country', view).addEventListener('change', e => { explore.ttCountry = e.target.value; saveExplore(); paintLinks(); });
  $('#tt-period', view).addEventListener('change', e => { explore.ttPeriod = e.target.value; saveExplore(); paintLinks(); });
  $('[data-tt-add]', view).addEventListener('click', () => openAddModal(null, { platform: 'TikTok', country: explore.ttCountry, mediaType: 'video', ratio: '9:16' }));
  paintLinks();
  renderTikTokMood($('#tt-mood', view));
  $('[data-quick]', view).append(quickBar({
    placeholder: 'Colle un ou plusieurs liens TikTok, ou tape un mot-clé',
    country: () => explore.ttCountry,
    onKeyword: (kw, out) => {
      const q = encodeURIComponent(kw);
      out.innerHTML = `<div class="kw-actions"><span>Recherche « ${esc(kw)} » :</span>
        <a class="btn btn-sm" href="https://www.tiktok.com/search/video?q=${q}" target="_blank" rel="noopener noreferrer">Vidéos TikTok ↗</a>
        <a class="btn btn-sm" href="https://www.tiktok.com/tag/${encodeURIComponent(kw.replace(/^#/, '').replace(/\s+/g, ''))}" target="_blank" rel="noopener noreferrer">Hashtag #${esc(kw.replace(/^#/, '').replace(/\s+/g, ''))} ↗</a>
        <a class="btn btn-sm" href="${TT_LINKS[0].url(explore.ttCountry, explore.ttPeriod)}" target="_blank" rel="noopener noreferrer">Top Ads ↗</a>
        <button type="button" class="btn btn-sm" data-kw-meta>Pubs Meta sur ce mot-clé</button>
        <span class="muted small">TikTok n'autorise pas la recherche automatique : Moodads cherche dans les vidéos des comptes du moodboard. Pour le reste, ouvre la recherche TikTok, copie les liens des vidéos qui t'inspirent et colle-les ici : tout est rempli automatiquement.</span></div>
        <div data-tt-matches>${loadingHtml(`Recherche « ${kw} »`, 'Dans les vidéos des comptes du moodboard…')}</div>`;
      $('[data-kw-meta]', out).addEventListener('click', () => {
        explore.source = 'meta'; explore.q = kw; explore.countries = [explore.ttCountry]; explore.results = null; saveExplore();
        renderExplorer($('#view')); runSearch(false);
      });
      ttKeyword(kw, $('[data-tt-matches]', out));
    },
  }));
}

function showExploreIntro() {
  $('#ex-results').innerHTML = `
    <div class="empty">
      <h2>Lance une recherche</h2>
      <p>Tape un mot-clé ou une marque, choisis un ou plusieurs pays, puis clique sur Rechercher. Moodads affiche les pubs actives, avec leur durée de diffusion et leur nombre de variantes.</p>
      <p class="muted" style="font-size:13px">Une pub active depuis ${esc(state.settings.perf_min_days ?? 30)} jours ou plus, ou avec ${esc(state.settings.perf_min_variants ?? 3)} variantes ou plus, est marquée « Performante ».</p>
    </div>`;
}

function showSearching() {
  const names = (explore.countries || []).map(c => COUNTRY_NAME[c] || c).join(', ');
  $('#ex-filters').innerHTML = '';
  $('#ex-results').innerHTML = '';
  $('#ex-status').innerHTML = `<div class="status"><span class="spinner" aria-hidden="true"></span><div><b>Recherche en cours sur la Meta Ad Library</b><span class="muted">${esc(names)} · compte 10 à 20 secondes par pays.</span></div></div>`;
}

// « Plus récentes » demande à Meta ses pubs les plus récentes ; les autres tris partent de son
// classement par impressions (la couverture), puis sont appliqués dans Moodads.
const metaOrder = () => (explore.sort === 'recent' ? 'recent' : 'reach');

async function runSearch(refresh) {
  const form = $('.explore-form');
  if (!form || explore.loading) return;
  const q = form.q.value.trim();
  if (q.length < 2) { toast('Tape au moins 2 caractères.', true); return; }
  if (!explore.countries.length) { toast('Choisis au moins un pays.', true); return; }
  if (explore.countries.length > 5) { toast('Choisis 5 pays au maximum.', true); return; }
  explore.q = q;
  explore.media = form.media.value;
  saveExplore();
  explore.loading = true;
  $('button[type=submit]', form).disabled = true;
  showSearching();
  const qs = new URLSearchParams({ q, country: explore.countries.join(','), media: explore.media, order: metaOrder() });
  if (refresh) qs.set('refresh', '1');
  try {
    explore.results = await api(`/meta/search?${qs}`);
  } catch (e) {
    explore.results = null;
    explore.loading = false;
    if ($('#ex-status')) {
      $('#ex-status').innerHTML = `<div class="status err"><div><b>La recherche n'a pas abouti</b><span>${esc(e.message)}</span></div></div>`;
      $('.explore-form button[type=submit]').disabled = false;
    }
    return;
  }
  explore.loading = false;
  if ($('#ex-status')) {
    $('.explore-form button[type=submit]').disabled = false;
    renderExploreResults();
  } else {
    toast(`Recherche « ${q} » terminée : ouvre Explorer pour voir les résultats.`);
  }
}

function renderExploreResults() {
  const data = explore.results;
  const status = $('#ex-status');
  if (!status || !data) return; // l'utilisateur est sur un autre onglet
  const totals = Object.entries(data.totals || {}).filter(([, n]) => n != null)
    .map(([c, n]) => `${fmtNumber(n)} en ${COUNTRY_NAME[c] || c}`).join(', ');
  status.innerHTML = `
    <div class="result-info">
      <span><b>${data.ads.length} pubs</b> pour « ${esc(data.query)} »${totals ? ` · environ ${esc(totals)} au total` : ''}</span>
      <span class="result-actions"><button type="button" class="btn btn-sm" data-follow>★ Suivre cette recherche</button><button type="button" class="link-btn" data-refresh>Actualiser</button></span>
    </div>
    ${data.errors?.length ? `<div class="status warn"><div><b>Certains pays n'ont pas pu être chargés</b><span>${esc(data.errors.join(' '))}</span></div></div>` : ''}`;
  $('[data-refresh]', status).addEventListener('click', () => runSearch(true));
  $('[data-follow]', status).addEventListener('click', e => followSearch(e.currentTarget));

  const bar = $('#ex-filters');
  bar.innerHTML = '';
  const perf = el(`<button type="button" class="chip${explore.onlyPerf ? ' on' : ''}" aria-pressed="${explore.onlyPerf}">★ Performantes uniquement</button>`);
  perf.addEventListener('click', () => { explore.onlyPerf = !explore.onlyPerf; saveExplore(); renderExploreResults(); });
  bar.append(perf, el('<span class="divider-v"></span>'));
  TYPES.forEach(([v, l]) => {
    const c = el(`<button type="button" class="chip${explore.types.includes(v) ? ' on' : ''}" aria-pressed="${explore.types.includes(v)}">${esc(l)}</button>`);
    c.addEventListener('click', () => {
      explore.types = explore.types.includes(v) ? explore.types.filter(x => x !== v) : [...explore.types, v];
      saveExplore(); renderExploreResults();
    });
    bar.append(c);
  });
  const sort = el(`<select class="chip" aria-label="Trier">${optionsHtml([['reach', 'Plus de couverture'], ['recent', 'Plus récentes'], ['days', 'Plus longue diffusion'], ['variants', 'Plus de variantes']], explore.sort)}</select>`);
  sort.addEventListener('change', () => {
    explore.sort = sort.value; saveExplore();
    // Passer de « Plus récentes » aux autres tris (ou l'inverse) relance la recherche chez Meta.
    if ((data.order || 'reach') !== metaOrder()) runSearch(false);
    else renderExploreResults();
  });
  bar.append(sort);

  let ads = data.ads.filter(a => (!explore.onlyPerf || a.performing) && (!explore.types.length || explore.types.includes(a.media_type)));
  const rank = a => a.reach_rank || 1e9;
  const sorters = {
    reach: (a, b) => rank(a) - rank(b),
    days: (a, b) => b.days - a.days,
    variants: (a, b) => b.variants - a.variants || b.days - a.days,
    recent: (a, b) => b.start_date - a.start_date,
  };
  ads = [...ads].sort(sorters[explore.sort] || sorters.reach);

  const results = $('#ex-results');
  results.innerHTML = '';
  if (!ads.length) {
    results.append(el(`<div class="empty"><h2>Aucune pub à afficher</h2><p>${data.ads.length ? 'Enlève un filtre pour voir plus de résultats.' : 'Essaie un autre mot-clé, une marque ou un autre pays.'}</p></div>`));
    return;
  }
  const passes = a => (!explore.onlyPerf || a.performing) && (!explore.types.length || explore.types.includes(a.media_type));
  results.append(pagedGrid(ads, metaCard, {
    loadMoreLabel: 'Charger plus de pubs Meta (10 à 20 s)',
    loadMore: data.more_available ? async () => {
      const qs = new URLSearchParams({ q: data.query, country: data.countries.join(','), media: data.media, order: data.order || 'reach', more: '1' });
      const r = await api(`/meta/search?${qs}`);
      data.ads = data.ads.concat(r.new_ads);
      data.more_available = r.more_available;
      const info = $('#ex-status .result-info b');
      if (info) info.textContent = `${data.ads.length} pubs`;
      const fresh = r.new_ads.filter(passes);
      if (!fresh.length && r.more_available) return [];
      return r.more_available || fresh.length ? fresh : null;
    } : null,
  }));
}

function heartButton(ad) {
  const b = el(`<button type="button" class="heart${ad.saved_id ? ' on' : ''}" aria-label="${ad.saved_id ? 'Déjà enregistrée' : 'Enregistrer dans la bibliothèque'}" title="${ad.saved_id ? 'Déjà dans ta bibliothèque' : 'Enregistrer'}">${ad.saved_id ? '♥' : '♡'}</button>`);
  b.addEventListener('click', e => { e.stopPropagation(); saveMetaAd(ad, b); });
  return b;
}

async function saveMetaAd(ad, button, ratioHint) {
  if (ad.saved_id) { toast('Déjà dans ta bibliothèque'); return; }
  if (button.disabled) return;
  button.disabled = true;
  button.classList.add('busy');
  const card = button.closest('.card, .drawer');
  const img = card?.querySelector('img');
  const ratio = ratioHint || (img && img.naturalWidth ? ratioOf(img.naturalWidth, img.naturalHeight) : '');
  try {
    const fav = await api('/meta/save', { method: 'POST', body: { ad_id: ad.id, country: ad.countries[0], ratio } });
    ad.saved_id = fav.id;
    $$('.heart').forEach(h => {
      if (h._ad === ad) { h.classList.add('on'); h.textContent = '♥'; h.setAttribute('aria-label', 'Déjà enregistrée'); }
    });
    button.classList.add('on');
    if (button.classList.contains('heart')) button.textContent = '♥';
    else button.textContent = '♥ Dans ta bibliothèque';
    toast(fav.media_copied ? 'Enregistrée dans ta bibliothèque' : 'Enregistrée, mais le visuel n\'a pas pu être copié');
  } catch (e) {
    toast(e.message, true);
  } finally {
    button.disabled = false;
    button.classList.remove('busy');
  }
}

function metaCard(ad) {
  const typeLabel = TYPE_LABEL[ad.media_type] || '';
  const platforms = (ad.platforms || []).filter(p => p === 'Facebook' || p === 'Instagram').map(p => SHORT_PLATFORM[p]).join(' · ');
  const card = el(`
    <article class="card" tabindex="0" aria-label="${esc(ad.page_name)}">
      <div class="card-media">
        ${ad.preview_url ? `<img ${imgSrc(ad.preview_url)} alt="Pub de ${esc(ad.page_name)}" loading="lazy">` : '<div class="placeholder">Aperçu indisponible</div>'}
        <span class="badge tl">${ad.media_type === 'video' ? ICON.play : ''}${esc(typeLabel)}</span>
        ${ad.performing ? '<span class="badge bl perf">★ Performante</span>' : ''}
        <span class="badge br" title="Active depuis le ${esc(fmtUnix(ad.start_date))}">${ad.days} j</span>
      </div>
      <div class="card-body">
        <div class="card-title">${esc(ad.page_name || 'Annonceur inconnu')}${ad.reach_rank ? ` <span class="reach-pill" title="Classement Meta par impressions en ${esc(COUNTRY_NAME[ad.reach_country] || ad.reach_country)}">Couverture n° ${ad.reach_rank}</span>` : ''}</div>
        ${ad.body || ad.title ? `<div class="clamp-2">${esc(ad.body || ad.title)}</div>` : ''}
        <div class="card-sub">${[ad.countries.join(', '), ad.variants > 1 ? `${ad.variants} variantes` : '1 variante', platforms].filter(Boolean).map(esc).join('<span class="dot"></span>')}</div>
      </div>
    </article>`);
  const heart = heartButton(ad);
  heart._ad = ad;
  $('.card-media', card).append(heart, plusButton({
    onPick: async folderId => {
      const img = $('img', card);
      const fav = await api('/meta/save', { method: 'POST', body: {
        ad_id: ad.id, country: ad.countries[0], folder_id: folderId,
        ratio: img && img.naturalWidth ? ratioOf(img.naturalWidth, img.naturalHeight) : '' } });
      ad.saved_id = fav.id;
      markHeart(heart);
      await placeInFolder(fav, folderId);
    },
  }));
  const img = $('img', card);
  if (img) img.addEventListener('error', () => imgFailed(img) && img.replaceWith(el('<div class="placeholder">Aperçu indisponible</div>')));
  if (ad.video_url) {
    let video = null;
    card.addEventListener('mouseenter', () => {
      if (!video) {
        video = el(`<video class="hover-video" muted loop playsinline preload="auto" referrerpolicy="no-referrer"></video>`);
        video.src = ad.video_url;
        $('.card-media', card).append(video);
      }
      video.play().catch(() => {});
    });
    card.addEventListener('mouseleave', () => video?.pause());
  }
  const open = () => openMetaDrawer(ad);
  card.addEventListener('click', open);
  card.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
  return card;
}

// Couverture d'une pub Meta : chiffres officiels quand Meta les publie (pubs politiques ou sociales),
// sinon sa place dans le classement Meta par impressions pour la recherche.
function coverageHtml(ad) {
  const total = explore.results?.totals?.[ad.reach_country];
  const tiles = [];
  if (ad.reach_rank) tiles.push(['Couverture', `n° ${ad.reach_rank}`, total ? `sur ${fmtNumber(total)} pubs en ${COUNTRY_NAME[ad.reach_country] || ad.reach_country}` : `en ${COUNTRY_NAME[ad.reach_country] || ad.reach_country}`]);
  if (ad.impressions_text) tiles.push(['Impressions', ad.impressions_text, 'chiffre Meta']);
  if (ad.reach_text) tiles.push(['Personnes touchées', ad.reach_text, 'estimation Meta']);
  if (ad.spend_text) tiles.push(['Dépenses', ad.spend_text, 'chiffre Meta']);
  if (!tiles.length) {
    return `<p class="muted small">Couverture : ${(explore.results?.order || 'reach') === 'recent'
      ? 'choisis le tri « Plus de couverture » pour voir la place de cette pub dans le classement Meta par impressions.'
      : 'Meta ne classe que les pubs de la recherche principale ; celle-ci vient de « Charger plus ».'}</p>`;
  }
  return `<div class="stat-tiles cover">${tiles.map(([l, v, s]) => `<div class="tile"><span>${esc(l)}</span><b>${esc(v)}</b><span>${esc(s)}</span></div>`).join('')}</div>
    ${ad.reach_rank && !ad.impressions_text ? '<p class="muted small">n° 1 = la pub la plus vue parmi les pubs actives sur ce mot-clé, d\'après le classement par impressions de la Meta Ad Library. Meta ne publie le nombre exact d\'impressions que pour les pubs politiques ou sociales.</p>' : ''}`;
}

function openMetaDrawer(ad) {
  closeDrawer();
  const media = ad.video_url
    ? `<video src="${esc(ad.video_url)}" poster="${esc(ad.preview_url)}" controls playsinline preload="metadata"></video>`
    : ad.preview_url ? `<img src="${esc(ad.image_url || ad.preview_url)}" alt="Pub de ${esc(ad.page_name)}" referrerpolicy="no-referrer">` : '<div class="placeholder">Aperçu indisponible</div>';
  const overlay = el('<div class="overlay"></div>');
  const drawer = el(`
    <aside class="drawer" role="dialog" aria-modal="true" aria-label="Pub de ${esc(ad.page_name)}">
      <div class="drawer-head"><h2>${esc(ad.page_name || 'Pub Meta')}</h2><button type="button" class="btn btn-ghost btn-sm" data-close aria-label="Fermer">✕</button></div>
      <div class="drawer-body">
        <div class="drawer-media">${media}</div>
        ${ad.performing ? `<div class="perf-note">★ Performante : ${ad.days >= (state.settings.perf_min_days ?? 30) ? `active depuis ${ad.days} jours` : `${ad.variants} variantes en diffusion`}</div>` : ''}
        ${coverageHtml(ad)}
        <dl class="info-list">
          <dt>Active depuis</dt><dd>${ad.days} jours (le ${esc(fmtUnix(ad.start_date))})</dd>
          <dt>Variantes</dt><dd>${ad.variants}</dd>
          <dt>Format</dt><dd>${esc(TYPE_LABEL[ad.media_type] || '')}${ad.cards_count > 1 ? ` · ${ad.cards_count} visuels` : ''}</dd>
          <dt>Pays</dt><dd>${esc(ad.countries.map(c => COUNTRY_NAME[c] || c).join(', '))}</dd>
          <dt>Plateformes</dt><dd>${esc((ad.platforms || []).map(p => SHORT_PLATFORM[p] || p).join(', ') || 'Non précisées')}</dd>
          ${ad.cta ? `<dt>Bouton</dt><dd>${esc(ad.cta)}</dd>` : ''}
          ${ad.link_url ? `<dt>Destination</dt><dd><a href="${esc(ad.link_url)}" target="_blank" rel="noopener noreferrer">${esc(domain(ad.link_url) || ad.link_url)} ↗</a></dd>` : ''}
        </dl>
        ${ad.title ? `<div><div class="lbl">Titre</div><div>${esc(ad.title)}</div></div>` : ''}
        ${ad.body ? `<div><div class="lbl">Texte de la pub</div><div class="ad-text">${esc(ad.body)}</div></div>` : ''}
      </div>
      <div class="drawer-foot">
        <a class="btn btn-sm" href="${esc(ad.library_url)}" target="_blank" rel="noopener noreferrer">Voir sur la Meta Ad Library ↗</a>
        <span></span>
        <button type="button" class="btn btn-primary${ad.saved_id ? ' on' : ''}" data-save>${ad.saved_id ? '♥ Dans ta bibliothèque' : '♡ Enregistrer'}</button>
      </div>
    </aside>`);
  $('#drawer-root').append(overlay, drawer);
  const save = $('[data-save]', drawer);
  save.addEventListener('click', () => {
    const v = $('.drawer-media video', drawer);
    const hint = v && v.videoWidth ? ratioOf(v.videoWidth, v.videoHeight) : '';
    saveMetaAd(ad, save, hint).then(() => {
      $$('#ex-results .heart').forEach(h => { if (h._ad === ad && ad.saved_id) { h.classList.add('on'); h.textContent = '♥'; } });
    });
  });
  const close = () => closeDrawer();
  overlay.addEventListener('click', close);
  $('[data-close]', drawer).addEventListener('click', close);
  drawer._close = close;
  $('[data-close]', drawer).focus();
}

// ---------- Navigation ----------
const ROUTES = {
  accueil: renderHome,
  bibliotheque: renderLibrary,
  explorer: renderExplorer,
  tendances: renderTrends,
  parametres: renderSettings,
};

function route() {
  closePopover();
  document.body.classList.remove('selecting', 'dragging');
  const name = location.hash.replace(/^#\//, '') || 'accueil';
  const render = ROUTES[name] || ROUTES.accueil;
  $$('.nav a').forEach(a => a.classList.toggle('active', a.dataset.route === name));
  const view = $('#view');
  render(view);
}

document.addEventListener('click', e => {
  const add = e.target.closest('[data-action="add"]');
  if (add) { e.preventDefault(); openAddModal(); }
});

document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (openPop) { closePopover(); return; }
  const modal = $('#modal-root .modal-wrap');
  if (modal) { modal._close(); return; }
  const drawer = $('#drawer-root .drawer');
  if (drawer) drawer._close();
});

document.addEventListener('paste', e => {
  const modal = $('#modal-root .modal-wrap');
  if (modal) { modal._onPaste(e); return; }
  if (e.target instanceof Element && e.target.closest('input, textarea, select')) return;
  const onTikTok = location.hash === '#/explorer' && explore.source === 'tiktok';
  const preset = onTikTok ? { platform: 'TikTok', country: explore.ttCountry, mediaType: 'video', ratio: '9:16' } : {};
  const item = [...(e.clipboardData?.items || [])].find(i => i.kind === 'file' && /^(image|video)\//.test(i.type));
  if (item) { e.preventDefault(); openAddModal(item.getAsFile(), preset); return; }
  // Un ou plusieurs liens collés : ajout automatique, sans formulaire.
  const text = (e.clipboardData?.getData('text') || '').trim();
  if (/https?:\/\/\S+/i.test(text)) {
    e.preventDefault();
    const folderId = location.hash === '#/bibliotheque' && typeof state.filters.folder === 'number' ? state.filters.folder : null;
    quickAdd(text, { folderId, country: onTikTok ? explore.ttCountry : undefined })
      .then(() => { if (location.hash === '#/bibliotheque' || location.hash === '#/accueil' || !location.hash) route(); })
      .catch(err => toast(err.message, true));
  }
});

async function init() {
  try { document.documentElement.dataset.theme = localStorage.getItem('moodads.theme') || 'light'; } catch { /* rien */ }
  try {
    [state.settings, state.tags] = await Promise.all([api('/settings'), api('/tags')]);
    applyTheme();
  } catch (e) { toast(e.message, true); }
  window.addEventListener('hashchange', route);
  route();
}
init();
