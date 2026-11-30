/* Captures pour la vidéo explicative : prépare l'onglet voulu de la démo, puis ouvre une fiche si demandé.
   Paramètres : src (meta|tiktok|pinterest|google|youtube), sort, open (n° de carte), y (défilement), wait (ms). */
(() => {
  const p = new URLSearchParams(location.search);
  try {
    localStorage.clear();
    localStorage.setItem('moodads.theme', 'light');
    localStorage.setItem('moodads.explore', JSON.stringify({
      source: p.get('src') || 'meta', q: 'typology', countries: ['FR'], media: 'all', sort: p.get('sort') || 'reach',
      ttCountry: 'FR', pinCountry: 'FR', ytCountry: 'FR', gDomain: 'typology.com', gCountry: 'FR', gPlatform: 'all',
    }));
    // Filtre de la bibliothèque (ex. type=static,carousel)
    if (p.get('type')) localStorage.setItem('moodads.filters', JSON.stringify({ type: p.get('type').split(',') }));
  } catch { /* stockage indisponible */ }
  const style = document.createElement('style');
  style.textContent = '.demo-bar{display:none!important} *{transition:none!important;animation:none!important}';
  document.head.append(style);
  window.addEventListener('load', () => {
    setTimeout(() => {
      if (p.get('y')) document.scrollingElement.scrollTo(0, +p.get('y'));
      // Vidéos : afficher une image (sinon les cartes vidéo restent vides sur la capture).
      document.querySelectorAll('video').forEach(v => { v.preload = 'auto'; v.muted = true; try { v.currentTime = 0.5; } catch { /* rien */ } });
      const n = +(p.get('open') || 0);
      if (n) {
        const card = [...document.querySelectorAll('#view .card')][n - 1];
        if (card) card.click();
      }
    }, +(p.get('wait') || 5000));
  });
})();
