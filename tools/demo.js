/* Moodads – mode démo (site statique, sans serveur).
   Remplace les appels à l'API locale par un instantané figé (api.json), fabriqué par tools/build_demo.py.
   Lecture seule : les modifications sont refusées avec un message clair. */
(() => {
  const realFetch = window.fetch.bind(window);
  let dataPromise = null;
  // Chemin relatif : la démo marche à la racine d'un site (Netlify) comme dans une page claude.ai.
  const load = () => (dataPromise ||= realFetch('api.json', { cache: 'no-cache' }).then(r => r.json()));
  const reply = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const fail = msg => reply({ error: msg }, 400);
  const READ_ONLY = 'Démo : les modifications sont désactivées. Installe Moodads sur ton ordinateur pour enregistrer tes propres pubs.';
  let settingsPatch = {};

  /** Même clé que build_demo.py : chemin + paramètres triés, sans « refresh » ni valeurs vides. */
  function keyOf(u) {
    const pairs = [...u.searchParams].filter(([k, v]) => v && k !== 'refresh')
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
    const qs = new URLSearchParams(pairs).toString();
    return u.pathname.replace(/^\/api/, '') + (qs ? `?${qs}` : '');
  }

  function listFavorites(all, p) {
    let items = all.slice();
    const q = (p.get('q') || '').trim().toLowerCase();
    if (q) items = items.filter(f => [f.title, f.advertiser, f.notes].some(v => String(v || '').toLowerCase().includes(q)));
    for (const [field, key] of [['media_type', 'type'], ['platform', 'platform'], ['country', 'country'], ['ratio', 'ratio']]) {
      const vals = (p.get(key) || '').split(',').filter(Boolean);
      if (vals.length) items = items.filter(f => vals.includes(f[field]));
    }
    for (const t of (p.get('tags') || '').split(',').filter(Boolean)) items = items.filter(f => (f.tags || []).some(x => String(x.id) === t));
    const folder = p.get('folder') || '';
    if (folder === 'none') items = items.filter(f => f.folder_id == null);
    else if (/^\d+$/.test(folder)) items = items.filter(f => String(f.folder_id) === folder);
    const minRating = +(p.get('min_rating') || 0);
    if (minRating) items = items.filter(f => (f.rating || 0) >= minRating);
    const sort = p.get('sort') || 'recent';
    items.sort(sort === 'rating' ? (a, b) => (b.rating || 0) - (a.rating || 0) || String(b.created_at).localeCompare(String(a.created_at))
      : sort === 'oldest' ? (a, b) => String(a.created_at).localeCompare(String(b.created_at))
        : (a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    const limit = +(p.get('limit') || 0);
    return limit ? items.slice(0, limit) : items;
  }

  function available(data, prefix, param) {
    return [...new Set(Object.keys(data).filter(k => k.startsWith(prefix)).map(k => new URLSearchParams(k.split('?')[1] || '').get(param)).filter(Boolean))];
  }

  async function handle(url, method, body) {
    const data = await load();
    const path = url.pathname.replace(/^\/api/, '');
    if (method !== 'GET') {
      if (method === 'PUT' && path === '/settings') {  // thème, tris… gardés le temps de la visite
        settingsPatch = { ...settingsPatch, ...(body ? JSON.parse(body) : {}) };
        return reply({ ...data['/settings'], ...settingsPatch });
      }
      return fail(READ_ONLY);
    }
    if (path === '/settings') return reply({ ...data['/settings'], ...settingsPatch });
    if (path === '/favorites') return reply(listFavorites(data.__favorites || [], url.searchParams));
    const fav = path.match(/^\/favorites\/(\d+)$/);
    if (fav) return data[`/api-fav/${fav[1]}`] ? reply(data[`/api-fav/${fav[1]}`]) : fail('Pub introuvable dans la démo.');
    if (path === '/meta/search' && url.searchParams.get('more') === '1') return reply({ new_ads: [], more_available: false });

    const key = keyOf(url);
    let hit = data[key];
    if (!hit && path === '/trends') hit = data['/trends'];
    if (!hit && path === '/pinterest/trends') hit = data[Object.keys(data).find(k => k.startsWith('/pinterest/trends'))];
    if (hit) return hit.__error ? fail(hit.__error) : reply(hit);

    const fr = list => list.map(v => `« ${v} »`).join(', ');
    if (path === '/meta/search') return fail(`Démo : recherches Meta disponibles : ${fr(available(data, '/meta/search', 'q'))} (France).`);
    if (path === '/google/search') return fail(`Démo : site disponible : ${fr(available(data, '/google/search', 'domain'))} (France).`);
    if (path === '/tiktok/creator') return fail(`Démo : comptes TikTok disponibles : ${fr(available(data, '/tiktok/creator', 'handle'))}.`);
    if (path === '/pinterest/feed') return fail(`Démo : comptes Pinterest disponibles : ${fr(available(data, '/pinterest/feed', 'target'))}.`);
    return fail('Cette donnée n\'est pas disponible dans la démo.');
  }

  window.fetch = (input, init = {}) => {
    const raw = typeof input === 'string' ? input : input.url;
    // L'app appelle toujours « /api/… » ; base fictive car l'origine peut être opaque dans une page intégrée.
    if (raw.startsWith('/api/')) {
      return handle(new URL(raw, 'https://demo.moodads'), (init.method || 'GET').toUpperCase(), init.body);
    }
    return realFetch(input, init);
  };

  // Réglages d'Explorer prêts pour la démo (première visite seulement).
  try {
    if (!localStorage.getItem('moodads.explore')) {
      localStorage.setItem('moodads.explore', JSON.stringify({
        source: 'meta', q: 'typology', countries: ['FR'], media: 'all', sort: 'reach',
        ttCountry: 'FR', pinCountry: 'FR', ytCountry: 'FR', gDomain: 'typology.com', gCountry: 'FR', gPlatform: 'all',
      }));
    }
  } catch { /* stockage indisponible : réglages par défaut */ }

  // Bandeau « Démo » et recherche Meta lancée d'office pour montrer des résultats.
  document.addEventListener('DOMContentLoaded', () => {
    const bar = document.createElement('div');
    bar.className = 'demo-bar';
    bar.innerHTML = '<b>Démo de Moodads</b><span>Aperçu en lecture seule, avec de vraies pubs figées (Typology, Sephora…). Dans Explorer, essaie les recherches « typology » et « sérum visage ».</span>';
    document.body.prepend(bar);
    const style = document.createElement('style');
    style.textContent = `.demo-bar{position:sticky;top:0;z-index:30;display:flex;gap:10px;flex-wrap:wrap;align-items:baseline;justify-content:center;
      padding:8px 16px;background:var(--yellow);color:var(--text);font-size:13px;text-align:center}
      .demo-bar b{font-weight:700}`;
    document.head.append(style);
    const autoSearch = () => setTimeout(() => {
      try {
        if (location.hash !== '#/explorer') return;
        if (explore.source === 'meta' && !explore.results && !explore.loading && document.querySelector('.explore-form')) runSearch(false);
        if (explore.source === 'google' && !explore.gData && !explore.gLoading && document.querySelector('#g-body')) loadGoogle({ domain: explore.gDomain || 'typology.com' });
      } catch { /* l'app n'est pas encore prête */ }
    }, 300);
    window.addEventListener('hashchange', autoSearch);
    document.addEventListener('click', e => { if (e.target instanceof Element && e.target.closest('.tabs, [data-source], .seg')) autoSearch(); });
    autoSearch();
  });
})();
