"""Vidéo explicative de Moodads (MP4 1920x1080, sans son, environ 80 s).

1. Captures de la démo :  powershell -File tools\\video\\capture.ps1
2. Puis :                 py -3 tools\\video\\build_video.py
   Crée une planche par écran (capture + textes), les rend avec Edge, puis assemble avec FFmpeg
   (léger zoom sur chaque planche, fondus entre les planches). Résultat : build/video/moodads-explication.mp4
"""

import html
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WORK = ROOT / "build" / "video"
SHOTS = WORK / "shots"
SLIDES = WORK / "slides"
OUT = WORK / "moodads-explication.mp4"
EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
FADE = 0.6

# (capture, étiquette, titre, [(type, texte)], durée en s) — type : how (comment chercher), tip (bon à savoir), limit (limite)
SLIDES_DATA = [
    (None, "", "intro", [], 4.5),
    ("01-accueil", "Accueil", "Ta veille pub en un coup d'œil",
     [("how", "Pubs enregistrées, formats, ajouts de la semaine"),
      ("tip", "Tes recherches suivies sont revérifiées à chaque lancement : les nouvelles pubs sont signalées")], 6.5),
    ("02-meta", "Meta · Facebook & Instagram", "Cherche par mot-clé ou par marque",
     [("how", "Un mot-clé ou une marque, puis 1 à 5 pays"),
      ("tip", "Trie par « Plus de couverture » ou « Plus récentes »"),
      ("limit", "Environ 30 pubs par recherche : « Charger plus » en ajoute")], 7),
    ("03-meta-fiche", "Meta · fiche d'une pub", "La couverture, d'après Meta",
     [("how", "Couverture n° 1 = la pub la plus vue sur ce mot-clé"),
      ("tip", "Durée de diffusion, variantes, plateformes, bouton d'action"),
      ("limit", "Meta ne publie le nombre exact d'impressions que pour les pubs politiques ou sociales")], 7),
    ("04-tiktok", "TikTok", "Un moodboard de comptes",
     [("how", "Suis des marques ou des créateurs : leurs 12 dernières vidéos s'affichent ici"),
      ("tip", "Un mot-clé cherche dans ces vidéos ; colle aussi des liens TikTok, tout est rempli"),
      ("limit", "TikTok n'autorise pas la recherche automatique sur tout TikTok")], 7),
    ("05-tiktok-fiche", "TikTok · fiche d'une vidéo", "Les stats de chaque vidéo",
     [("how", "Vues, j'aime, commentaires, partages et taux d'engagement"),
      ("limit", "Ventes et chiffre d'affaires ne sont pas publiés par TikTok")], 6.5),
    ("06-pinterest", "Pinterest", "Comptes, tableaux et tendances",
     [("how", "Suis des comptes ou des tableaux ; vois les tendances du pays"),
      ("tip", "Mode connecté (optionnel) : recherche complète par mot-clé"),
      ("limit", "Pas de tendances publiées pour la Suisse")], 7),
    ("07-google", "Google · Search, Display, YouTube", "Cherche par site web",
     [("how", "Tape le site de la marque, par exemple typology.com"),
      ("tip", "Toutes ses pubs Google : texte, image et vidéo YouTube")], 6.5),
    ("08-google-fiche", "Google · fiche d'une pub", "Dates, diffusions, audience",
     [("how", "Période de diffusion, format, thème, annonceur vérifié"),
      ("limit", "Diffusions et audience : seulement pour l'Union européenne")], 7),
    ("09-youtube", "YouTube", "Les vidéos populaires par pays",
     [("how", "Choisis un pays et une catégorie"),
      ("limit", "Demande une clé API YouTube gratuite, à ajouter dans Paramètres")], 6),
    ("10-bibliotheque", "Bibliothèque", "Range tes inspirations",
     [("how", "♡ pour enregistrer, + pour choisir un dossier"),
      ("tip", "Ctrl + V n'importe où : colle un lien ou une capture"),
      ("tip", "Exporte un dossier en planche PDF")], 7),
    ("11-tendances", "Tendances", "Ce qui marche en ce moment",
     [("how", "Formats, annonceurs, boutons, angles et accroches des pubs performantes"),
      ("limit", "Calculées sur les pubs que tu as explorées, pas sur tout le marché")], 6.5),
    (None, "", "outro", [], 5),
]

CSS = """
@page { size: 1920px 1080px; margin: 0 }
* { box-sizing: border-box; margin: 0 }
html, body { width: 1920px; height: 1080px; overflow: hidden }
body { background: #1c8f99; color: #fff; font-family: "Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif;
  -webkit-font-smoothing: antialiased; position: relative }
.shot { position: absolute; left: 640px; top: 150px; width: 1210px; height: 680px; border-radius: 22px; overflow: hidden;
  box-shadow: 0 0 0 8px rgba(255,255,255,.22), 0 40px 80px -30px rgba(0,0,0,.45); background: #fdf6ea }
.shot img { width: 100%; height: 100%; object-fit: cover; object-position: top left; display: block }
.side { position: absolute; left: 80px; top: 150px; width: 500px; display: flex; flex-direction: column; gap: 22px }
.label { align-self: flex-start; background: #f2ca50; color: #1f3a3d; font-weight: 700; font-size: 22px; padding: 8px 18px; border-radius: 999px }
h1 { font-size: 54px; line-height: 1.08; font-weight: 700; letter-spacing: -.01em; text-wrap: balance }
.pts { display: flex; flex-direction: column; gap: 16px; margin-top: 6px }
.pt { display: grid; grid-template-columns: 34px 1fr; gap: 14px; font-size: 25px; line-height: 1.35; align-items: start }
.ic { width: 34px; height: 34px; border-radius: 50%; display: grid; place-items: center; font-weight: 800; font-size: 19px; margin-top: 2px }
.how .ic { background: #fff; color: #1c8f99 }
.tip .ic { background: #74a65d; color: #fff }
.limit .ic { background: #f2762e; color: #fff }
.limit { color: #ffe3cf }
.brand { position: absolute; left: 80px; bottom: 60px; display: flex; align-items: center; gap: 14px; font-size: 24px; font-weight: 700; opacity: .9 }
.mark { width: 36px; height: 36px; border-radius: 10px; background: #fff; display: grid; grid-template-columns: 1fr 1fr; gap: 3px; padding: 6px }
.mark i { background: #1c8f99; border-radius: 2px } .mark i:nth-child(2) { background: #f2ca50 }
.legend { position: absolute; left: 640px; bottom: 60px; display: flex; gap: 30px; font-size: 20px; opacity: .9 }
.legend span { display: inline-flex; align-items: center; gap: 10px }
.dot { width: 14px; height: 14px; border-radius: 50% }
.center { position: absolute; inset: 0; display: flex; flex-direction: column; justify-content: center; padding: 0 160px; gap: 28px }
.center h1 { font-size: 120px; letter-spacing: -.02em }
.center p { font-size: 38px; line-height: 1.35; max-width: 1300px; opacity: .95 }
.chips { display: flex; gap: 16px; flex-wrap: wrap }
.chips span { background: rgba(255,255,255,.16); padding: 12px 24px; border-radius: 999px; font-size: 30px; font-weight: 600 }
.url { display: inline-block; background: #f2762e; padding: 18px 34px; border-radius: 999px; font-size: 44px; font-weight: 700; align-self: flex-start }
.bigmark { width: 110px; height: 110px; border-radius: 28px; background: #fff; display: grid; grid-template-columns: 1fr 1fr; gap: 9px; padding: 18px }
.bigmark i { background: #1c8f99; border-radius: 5px } .bigmark i:nth-child(2) { background: #f2ca50 }
"""

ICON = {"how": "→", "tip": "+", "limit": "!"}
# Captures montrées seulement en partie (hauteur visible, en pixels de la capture 1920x1080).
CROP = {"01-accueil": 450}


def nbsp(text):
    """Espaces insécables du français : « … », deux-points, points d'exclamation."""
    return (text.replace("« ", "« ").replace(" »", " »").replace(" :", " :")
            .replace(" !", " !").replace(" ?", " ?"))
MARK = '<span class="mark"><i></i><i></i><i></i><i></i></span>'


def crop_style(shot):
    """Capture recadrée : cadre moins haut, centré verticalement à la place du cadre normal."""
    if shot not in CROP:
        return ""
    h = round(1210 * CROP[shot] / 1920)
    return f' style="height:{h}px;top:{150 + (680 - h) // 2}px"'


def slide_html(shot, label, title, points):
    def e(text):
        return html.escape(nbsp(text))
    if title == "intro":
        body = f"""<div class="center"><div class="bigmark"><i></i><i></i><i></i><i></i></div>
          <h1>Moodads</h1><p>Ta veille pub, centralisée. Chaque plateforme se cherche différemment : voici comment, avec ses limites.</p>
          <div class="chips"><span>Meta</span><span>TikTok</span><span>Pinterest</span><span>Google</span><span>YouTube</span></div></div>"""
    elif title == "outro":
        body = f"""<div class="center"><div class="bigmark"><i></i><i></i><i></i><i></i></div>
          <h1>Essaie la démo</h1><div class="url">moodads-demo.netlify.app</div>
          <p>Gratuit, local, sans compte publicitaire. Créé par sariaka-rabe.</p></div>"""
    else:
        pts = "".join(f'<div class="pt {k}"><span class="ic">{ICON[k]}</span><span>{e(t)}</span></div>' for k, t in points)
        body = f"""<div class="side"><span class="label">{e(label)}</span><h1>{e(title)}</h1><div class="pts">{pts}</div></div>
          <div class="shot"{crop_style(shot)}><img src="{(SHOTS / (shot + '.png')).as_uri()}"></div>
          <div class="brand">{MARK}Moodads</div>
          <div class="legend"><span><i class="dot" style="background:#fff"></i>Comment chercher</span>
            <span><i class="dot" style="background:#74a65d"></i>Bon à savoir</span><span><i class="dot" style="background:#f2762e"></i>Limite</span></div>"""
    return f'<!doctype html><html lang="fr"><head><meta charset="utf-8"><style>{CSS}</style></head><body>{body}</body></html>'


def render_slides():
    if SLIDES.exists():
        shutil.rmtree(SLIDES)
    SLIDES.mkdir(parents=True)
    pngs = []
    for i, (shot, label, title, points, _) in enumerate(SLIDES_DATA):
        page = SLIDES / f"{i:02d}.html"
        page.write_text(slide_html(shot, label, title, points), encoding="utf-8")
        png = SLIDES / f"{i:02d}.png"
        subprocess.run([EDGE, "--headless=new", "--disable-gpu", "--no-first-run", f"--user-data-dir={WORK / 'edge-slides'}",
                        "--hide-scrollbars", "--allow-file-access-from-files", "--window-size=1920,1080",
                        "--force-device-scale-factor=1", "--virtual-time-budget=3000", f"--screenshot={png}", page.as_uri()],
                       check=True, capture_output=True, timeout=120)
        pngs.append(png)
        print("planche", png.name, flush=True)
    return pngs


def assemble(pngs):
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        sys.exit("FFmpeg introuvable : installe-le (winget install Gyan.FFmpeg).")
    fps = 30
    args, filters = [ffmpeg, "-y", "-hide_banner", "-loglevel", "error"], []
    durs = [d for *_, d in SLIDES_DATA]
    for i, png in enumerate(pngs):
        args += ["-loop", "1", "-framerate", str(fps), "-t", str(durs[i]), "-i", str(png)]
        frames = int(durs[i] * fps)
        # Léger zoom avant (Ken Burns), rendu en 2x puis réduit pour rester net et sans tremblement.
        filters.append(f"[{i}:v]scale=3840:2160,zoompan=z='1+0.035*on/{frames}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'"
                       f":d=1:s=1920x1080:fps={fps},format=yuv420p,setsar=1[v{i}]")
    last, offset = "v0", 0.0
    for i in range(1, len(pngs)):
        offset += durs[i - 1] - FADE
        out = f"x{i}"
        filters.append(f"[{last}][v{i}]xfade=transition=fade:duration={FADE}:offset={offset:.2f}[{out}]")
        last = out
    args += ["-filter_complex", ";".join(filters), "-map", f"[{last}]", "-c:v", "libx264", "-preset", "slow",
             "-crf", "20", "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(OUT)]
    subprocess.run(args, check=True)
    total = sum(durs) - FADE * (len(durs) - 1)
    print(f"Vidéo : {OUT} ({total:.0f} s, {OUT.stat().st_size / 1e6:.1f} Mo)")


if __name__ == "__main__":
    missing = [s for s, *_ in SLIDES_DATA if s and not (SHOTS / f"{s}.png").exists()]
    if missing:
        sys.exit(f"Captures manquantes : {missing}. Lance d'abord tools\\video\\capture.ps1")
    assemble(render_slides())
