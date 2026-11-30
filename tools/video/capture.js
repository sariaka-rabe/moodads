/* Captures pour la vidéo explicative : prépare l'onglet voulu de la démo, ouvre une fiche si demandé,
   puis relève la position des éléments à mettre en lumière.
   Paramètres : src (meta|tiktok|pinterest|google|youtube), sort, type (filtre bibliothèque), open (n° de carte),
   wait (ms avant l'ouverture), sel (JSON : [[sélecteur CSS, index ou -1 pour tous], …]). */
(() => {
  const p = new URLSearchParams(location.search);
  try {
    localStorage.clear();
    localStorage.setItem('moodads.theme', 'light');
    localStorage.setItem('moodads.explore', JSON.stringify({
      source: p.get('src') || 'meta', q: 'typology', countries: ['FR'], media: 'all', sort: p.get('sort') || 'reach',
      ttCountry: 'FR', pinCountry: 'FR', ytCountry: 'FR', gDomain: 'typology.com', gCountry: 'FR', gPlatform: 'all',
    }));
    if (p.get('type')) localStorage.setItem('moodads.filters', JSON.stringify({ type: p.get('type').split(',') }));
  } catch { /* stockage indisponible */ }
  const style = document.createElement('style');
  style.textContent = '.demo-bar{display:none!important} *{transition:none!important;animation:none!important}';
  document.head.append(style);

  function measure() {
    const specs = JSON.parse(p.get('sel') || '[]');
    const rects = specs.map(([s, i]) => {
      let els = [...document.querySelectorAll(s)].filter(e => e.getClientRects().length);
      if (i != null && i >= 0) els = els[i] ? [els[i]] : [];
      if (!els.length) return null;
      const r = els.map(e => e.getBoundingClientRect());
      const x = Math.min(...r.map(a => a.left)), y = Math.min(...r.map(a => a.top));
      return [x, y, Math.max(...r.map(a => a.right)) - x, Math.max(...r.map(a => a.bottom)) - y];
    });
    const tag = document.createElement('script');
    tag.type = 'application/json';
    tag.id = '__rects';
    tag.textContent = JSON.stringify({ w: innerWidth, h: innerHeight, rects });
    document.body.append(tag);
  }

  window.addEventListener('load', () => {
    setTimeout(async () => {
      // Recherche de la démo (Meta, Google) relancée ici : en temps réel, l'interface peut ne pas être prête plus tôt.
      try {
        if (location.hash === '#/explorer' && explore.source === 'meta' && !explore.results) await runSearch(false);
        if (location.hash === '#/explorer' && explore.source === 'google' && !explore.gData) await loadGoogle({ domain: 'typology.com' });
      } catch { /* rien */ }
      setTimeout(() => {
        document.querySelectorAll('video').forEach(v => { v.preload = 'auto'; v.muted = true; try { v.currentTime = 0.5; } catch { /* rien */ } });
        const n = +(p.get('open') || 0);
        if (n) {
          const card = [...document.querySelectorAll('#view .card')][n - 1];
          if (card) card.click();
        }
        setTimeout(measure, 2000);
      }, 2500);
    }, +(p.get('wait') || 5000));
  });
})();
