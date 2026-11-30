"""Vidéo tutoriel de Moodads : où cliquer, et pourquoi (MP4 1920x1080, voix off ElevenLabs + musique douce).

    py -3 tools\\video\\make_tutorial.py [--recapture] [--voice VOICE_ID]

Étapes :
1. capture  : Edge (invisible) ouvre chaque écran de la démo et relève la position des éléments à montrer.
2. voix     : une phrase par étape, générée par ElevenLabs (clé : variable ELEVENLABS_API_KEY), gardée en cache.
3. planches : capture plein écran, élément mis en lumière, curseur et légende (action + pourquoi + limite).
4. montage  : chaque planche dure le temps de sa phrase ; fondus doux ; musique en fond, baissée sous la voix.
Musique : build/video/music/*.mp3 (Pixabay Content License).
"""

import argparse
import hashlib
import html
import json
import re
import shutil
import subprocess
import sys
import time
import urllib.parse
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import voice  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
DEMO = ROOT / "demo"
WORK = ROOT / "build" / "video"
SHOTS, RECTS, AUDIO, FRAMES = (WORK / d for d in ("tuto-shots", "tuto-rects", "tuto-voice", "tuto-frames"))
MUSIC_DIR = WORK / "music"
OUT = WORK / "moodads-tutoriel.mp4"
EDGE = r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
PORT = 8032
SCALE = 1.2          # capture 1600x900 rendue en 1920x1080
FADE = 0.45          # fondu entre deux planches
LEAD = 0.35          # silence avant la voix sur chaque planche
TAIL = 0.55          # respiration après la voix

INTRO = ("Moodads rassemble ta veille publicitaire au même endroit : Meta, TikTok, Pinterest, Google et YouTube. "
         "Chaque plateforme se cherche différemment. Voici où cliquer, et pourquoi.")
OUTRO = "Essaie la démo sur moodads-demo point netlify point app."

# Écran → étapes. Une étape : sélecteur (index ou -1 pour tous), action, pourquoi, limite éventuelle, phrase dite.
SCENES = [
    ("accueil", "Accueil", "shot.html?wait=4000#/accueil", True, [
        ((".nav", -1), "Le menu", "Explorer pour chercher, Bibliothèque pour ranger, Tendances pour analyser", None,
         "Tout part du menu de gauche : Explorer pour chercher des pubs, Bibliothèque pour les ranger, et Tendances pour comprendre ce qui marche."),
        (("#veille", -1), "Ta veille", "Tes recherches suivies sont revérifiées à chaque lancement", None,
         "Sur l'accueil, ta veille revérifie tes recherches suivies à chaque lancement, et te signale les nouvelles pubs."),
    ]),
    ("meta", "Explorer · Meta", "shot.html?src=meta#/explorer", False, [
        (("[data-source]", -1), "Choisis la plateforme", "Chaque onglet a sa propre façon de chercher", None,
         "Dans Explorer, commence par choisir la plateforme. Chacune se cherche différemment."),
        ((".explore-form .search", -1), "Tape un mot-clé ou une marque", "Meta cherche dans le texte des pubs et le nom des annonceurs", None,
         "Sur Meta, tape un mot-clé ou le nom d'une marque. Par exemple : Typology."),
        ((".explore-form .search + *", 0), "Choisis les pays", "Jusqu'à 5 pays par recherche, puis Rechercher", None,
         "Choisis jusqu'à cinq pays, puis clique sur Rechercher."),
        (("#ex-filters select", -1), "Trie les résultats", "« Plus de couverture » = les plus vues · « Plus récentes » = les nouveautés",
         "Environ 30 pubs par recherche (« Charger plus » en ajoute)",
         "Trie par couverture pour voir les pubs les plus vues, ou par date pour repérer les nouveautés."),
        (("#ex-results .card", 0), "Lis la carte", "Jours de diffusion, variantes, badge « Performante »", None,
         "Chaque carte indique depuis combien de jours la pub tourne. Au-delà de trente jours, elle est marquée performante : signe qu'elle rapporte."),
    ]),
    ("meta-fiche", "Explorer · Meta", "shot.html?src=meta&open=1&wait=6000#/explorer", False, [
        ((".drawer .stat-tiles.cover", -1), "La couverture", "N° 1 = la pub la plus vue sur ce mot-clé",
         "Chiffres exacts publiés seulement pour les pubs politiques",
         "Clique sur une pub pour ouvrir sa fiche. Couverture numéro un : c'est la pub la plus vue sur ce mot-clé. Meta ne publie les chiffres exacts que pour les pubs politiques."),
        ((".drawer [data-save]", -1), "Enregistre-la", "Elle part dans ta bibliothèque, visuel compris", None,
         "Un clic sur ce bouton, et la pub part dans ta bibliothèque, avec son visuel."),
    ]),
    ("tiktok", "Explorer · TikTok", "shot.html?src=tiktok#/explorer", False, [
        ((".tt-accounts", -1), "Suis des comptes", "Marques, concurrents ou créateurs",
         "TikTok n'autorise pas la recherche automatique",
         "Sur TikTok, la recherche automatique n'est pas autorisée. Tu suis donc des comptes : des marques, des concurrents ou des créateurs."),
        (("#tt-grid", -1), "Ton moodboard", "Les 12 dernières vidéos de chaque compte · survole pour lire", None,
         "Leurs douze dernières vidéos forment ton moodboard. Survole une vidéo pour la lire."),
        (("#view .quick-bar", 0), "Cherche ou colle un lien", "Un mot-clé cherche dans ces vidéos · un lien est rempli tout seul", None,
         "Tape un mot-clé pour chercher dans ces vidéos, ou colle un lien TikTok : titre, créateur et tags sont remplis automatiquement."),
    ]),
    ("tiktok-fiche", "Explorer · TikTok", "shot.html?src=tiktok&open=2&wait=6000#/explorer", False, [
        ((".drawer .stat-tiles", 0), "Les stats de la vidéo", "Vues, j'aime, commentaires, partages et engagement",
         "Ventes et chiffre d'affaires non publiés par TikTok",
         "Chaque vidéo affiche ses vues, ses j'aime, ses commentaires et ses partages, avec son taux d'engagement. Les ventes, elles, ne sont pas publiées."),
    ]),
    ("pinterest", "Explorer · Pinterest", "shot.html?src=pinterest#/explorer", False, [
        (("#pin-session", -1), "Mode connecté (optionnel)", "Débloque la recherche complète par mot-clé", None,
         "Sur Pinterest, le mode connecté, en option, débloque la recherche complète par mot-clé. Tu te connectes toi-même : Moodads ne voit jamais ton mot de passe."),
        (("#pin-mood .tt-accounts", -1), "Suis des comptes ou des tableaux", "Leurs nouvelles épingles arrivent dans ton moodboard", None,
         "Sans connexion, suis des comptes ou des tableaux : leurs nouvelles épingles arrivent ici."),
    ]),
    ("google", "Explorer · Google", "shot.html?src=google#/explorer", False, [
        (("[data-gform] .search", -1), "Tape le site de la marque", "Google range les pubs par annonceur, pas par mot-clé", None,
         "Pour Google, tape le site web de la marque, par exemple typology point com : Google range les pubs par annonceur, pas par mot-clé."),
        (("#g-body .card", 0), "Toutes ses pubs", "Texte, image et vidéo YouTube", None,
         "Tu vois toutes ses pubs : texte, image et vidéos YouTube."),
    ]),
    ("google-fiche", "Explorer · Google", "shot.html?src=google&open=2&wait=6000#/explorer", False, [
        ((".drawer [data-details]", -1), "La fiche de la pub", "Dates de diffusion, format, thème, annonceur",
         "Diffusions et audience : Union européenne uniquement",
         "Sa fiche donne les dates de diffusion, le format et le thème. Le nombre de diffusions et l'audience ne sont publiés que dans l'Union européenne."),
    ]),
    ("youtube", "Explorer · YouTube", "shot.html?src=youtube#/explorer", False, [
        (("#view .panel", 0), "Les vidéos populaires", "Par pays et par catégorie", "Clé API YouTube gratuite, à ajouter dans Paramètres",
         "YouTube montre les vidéos populaires par pays. Il suffit d'ajouter une clé API gratuite dans les paramètres."),
    ]),
    ("bibliotheque", "Bibliothèque", "shot.html?type=static,carousel#/bibliotheque", False, [
        ((".folder-panel", -1), "Tes dossiers", "Par client, projet ou thème · glisse les pubs dessus", None,
         "Dans la bibliothèque, range tes pubs dans des dossiers : par client, par projet ou par thème."),
        (("#view .quick-bar", 0), "Ajoute en collant", "Ctrl + V : un lien ou une capture, rien à remplir", None,
         "Pour ajouter une pub, colle simplement un lien ou une capture avec Contrôle V, n'importe où dans l'app."),
        (("#view .card", 2), "Chaque visuel", "Clic = fiche, notes et tags · un dossier s'exporte en PDF", None,
         "Clique sur un visuel pour ajouter des notes et des tags. Et un dossier entier s'exporte en planche PDF."),
    ]),
    ("tendances", "Tendances", "shot.html#/tendances", False, [
        (("#trends-body .stats", 0), "Les chiffres clés", "Pubs observées, performantes, durée médiane",
         "Calculées sur les pubs que tu as explorées",
         "Enfin, les tendances résument les pubs que tu as observées : combien sont performantes, et depuis combien de temps elles tournent."),
        (("#trends-body .trend-grid", 1), "Ce qui marche", "Annonceurs et boutons d'action des pubs performantes", None,
         "Tu vois les annonceurs et les boutons d'action qui marchent le mieux. De quoi nourrir tes prochaines créas."),
    ]),
]


def log(*a):
    print(*a, flush=True)


# ---------- 1. Captures et positions ----------

def capture(recapture):
    for d in (SHOTS, RECTS):
        d.mkdir(parents=True, exist_ok=True)
    shutil.copy2(Path(__file__).parent / "capture.js", DEMO / "capture.js")
    page = (DEMO / "index.html").read_text(encoding="utf-8")
    page = page.replace('<script src="demo.js', '<script src="capture.js"></script>\n  <script src="demo.js')
    (DEMO / "shot.html").write_text(page, encoding="utf-8")
    server = subprocess.Popen([sys.executable, "-m", "http.server", str(PORT), "--bind", "127.0.0.1", "--directory", str(DEMO)],
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(1.5)
    try:
        for name, _, url, has_video, steps in SCENES:
            png, rj = SHOTS / f"{name}.png", RECTS / f"{name}.json"
            if png.exists() and rj.exists() and not recapture:
                continue
            sel = json.dumps([list(s[0]) for s in steps])
            path, _, frag = url.partition("#")
            full = f"http://127.0.0.1:{PORT}/{path}{'&' if '?' in path else '?'}sel={urllib.parse.quote(sel)}#{frag}"
            base = [EDGE, "--headless=new", "--disable-gpu", "--no-first-run", f"--user-data-dir={WORK / 'edge-tuto'}",
                    "--hide-scrollbars", "--window-size=1600,900", f"--force-device-scale-factor={SCALE}"]
            # Capture : délai réel fixe pour les écrans avec vidéos ou grosses images
            # (le temps virtuel d'Edge n'attend pas toujours leur chargement).
            shot_wait = "--timeout=13000" if has_video else "--virtual-time-budget=20000"
            subprocess.run(base + [shot_wait, f"--screenshot={png}", full], check=True, capture_output=True, timeout=180)
            # Positions : --dump-dom ignore --timeout, on utilise toujours le temps virtuel.
            dom = subprocess.run(base + ["--virtual-time-budget=20000", "--dump-dom", full], check=True,
                                 capture_output=True, timeout=180).stdout.decode("utf-8", "replace")
            m = re.search(r'<script type="application/json" id="__rects">(.*?)</script>', dom, re.S)
            if not m:
                sys.exit(f"Positions introuvables pour l'écran « {name} ».")
            rj.write_text(html.unescape(m.group(1)), encoding="utf-8")
            log(f"capture {name} : {json.loads(rj.read_text(encoding='utf-8'))['rects']}")
    finally:
        server.terminate()
        for f in ("capture.js", "shot.html"):
            (DEMO / f).unlink(missing_ok=True)


# ---------- 2. Voix off ----------

def pick_voice():
    vs = [v for v in voice.voices() if v["gender"] == "female"]
    fr = [v for v in vs if "fr" in (v["language"] or "").lower() or "french" in (v["accent"] or "").lower()]
    choice = (fr or vs or voice.voices())[0]
    log(f"voix : {choice['name']} ({choice['accent'] or choice['language'] or 'multilingue'})")
    return choice["id"]


def speak(lines, voice_id):
    AUDIO.mkdir(parents=True, exist_ok=True)
    files = []
    for i, text in enumerate(lines):
        h = hashlib.sha1(f"{voice_id}|{voice.MODEL}|{text}".encode()).hexdigest()[:12]
        f = AUDIO / f"{i:02d}-{h}.mp3"
        if not f.exists():
            voice.synth(text, voice_id, f, previous=lines[i - 1] if i else None,
                        following=lines[i + 1] if i + 1 < len(lines) else None)
            log(f"voix {i + 1}/{len(lines)}")
        files.append(f)
    return files


def duration(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
                         capture_output=True, text=True, check=True).stdout
    return float(out.strip())


# ---------- 3. Planches ----------

CSS = """
* { box-sizing: border-box; margin: 0 }
html, body { width: 1920px; height: 1080px; overflow: hidden; background: #1c8f99 }
body { font-family: "Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif; color: #1f3a3d; position: relative; -webkit-font-smoothing: antialiased }
.shot { position: absolute; inset: 0; width: 1920px; height: 1080px }
.spot { position: absolute; border-radius: 16px; border: 4px solid #f2ca50;
  box-shadow: 0 0 0 9999px rgba(18, 45, 48, .58), 0 0 0 10px rgba(242, 202, 80, .28) }
.cursor { position: absolute; width: 58px; height: 58px; filter: drop-shadow(0 6px 10px rgba(0,0,0,.35)) }
.ring { position: absolute; width: 64px; height: 64px; border-radius: 50%; border: 4px solid #fff; background: rgba(255,255,255,.18);
  transform: translate(-50%, -50%) }
.cap { position: absolute; left: 50%; transform: translateX(-50%); width: 1240px; background: #fff; border-radius: 26px;
  padding: 26px 34px; display: grid; grid-template-columns: 64px 1fr; gap: 6px 24px; align-items: start;
  box-shadow: 0 30px 70px -20px rgba(0,0,0,.5) }
.cap.bottom { bottom: 44px } .cap.top { top: 44px }
.num { grid-row: span 3; width: 64px; height: 64px; border-radius: 50%; background: #f2ca50; display: grid; place-items: center;
  font-size: 30px; font-weight: 800 }
.eyebrow { font-size: 20px; font-weight: 700; color: #1c8f99; text-transform: uppercase; letter-spacing: .06em }
.title { font-size: 40px; font-weight: 700; line-height: 1.15 }
.why { font-size: 27px; color: #4c6467; line-height: 1.35 }
.limit { grid-column: 2; font-size: 24px; color: #b4561d; font-weight: 600; display: flex; gap: 10px; align-items: center; margin-top: 4px }
.limit b { width: 30px; height: 30px; border-radius: 50%; background: #f2762e; color: #fff; display: grid; place-items: center; font-size: 18px }
.card { position: absolute; inset: 0; display: flex; flex-direction: column; justify-content: center; padding: 0 170px; gap: 30px; color: #fff }
.card h1 { font-size: 120px; line-height: 1; letter-spacing: -.02em }
.card p { font-size: 40px; line-height: 1.35; max-width: 1350px }
.chips { display: flex; gap: 16px } .chips span { background: rgba(255,255,255,.16); padding: 12px 26px; border-radius: 999px; font-size: 30px; font-weight: 600 }
.url { align-self: flex-start; background: #f2762e; padding: 18px 36px; border-radius: 999px; font-size: 46px; font-weight: 700 }
.mark { width: 112px; height: 112px; border-radius: 28px; background: #fff; display: grid; grid-template-columns: 1fr 1fr; gap: 9px; padding: 18px }
.mark i { background: #1c8f99; border-radius: 5px } .mark i:nth-child(2) { background: #f2ca50 }
"""

CURSOR = ('<svg viewBox="0 0 24 24"><path d="M4 2 L4 19 L8.6 14.8 L11.6 21.6 L14.6 20.3 L11.7 13.6 L18 13.6 Z" '
          'fill="#fff" stroke="#1f3a3d" stroke-width="1.6" stroke-linejoin="round"/></svg>')


def nbsp(t):
    return (t.replace("« ", "«\u00a0").replace(" »", "\u00a0»").replace(" :", "\u00a0:").replace(" !", "\u00a0!")
            .replace(" ?", "\u00a0?"))


def e(t):
    return html.escape(nbsp(t))


def card_html(kind):
    mark = '<div class="mark"><i></i><i></i><i></i><i></i></div>'
    if kind == "intro":
        inner = (f'{mark}<h1>Moodads</h1><p>{e("Ta veille pub, centralisée. Chaque plateforme se cherche différemment : voici où cliquer, et pourquoi.")}</p>'
                 '<div class="chips"><span>Meta</span><span>TikTok</span><span>Pinterest</span><span>Google</span><span>YouTube</span></div>')
    else:
        inner = (f'{mark}<h1>Essaie la démo</h1><div class="url">moodads-demo.netlify.app</div>'
                 f'<p>{e("Toutes tes sources d'inspiration pub, au même endroit. Créé par sariaka-rabe.")}</p>')
    return f'<div class="card">{inner}</div>'


def step_html(shot, rect, num, eyebrow, title, why, limit, view_w=1600):
    k = 1920 / (view_w or 1600)  # px CSS de la page → px de la capture 1920x1080
    x, y, w, h = (v * k for v in rect)
    pad = 10
    x, y, w, h = max(6, x - pad), max(6, y - pad), w + 2 * pad, h + 2 * pad
    w, h = min(w, 1914 - x), min(h, 1074 - y)
    # Curseur sur l'élément, légende du côté où il reste de la place.
    cx, cy = x + min(w * 0.62, w - 30), y + min(h * 0.62, h - 20)
    cap_pos = "top" if (y + h / 2) > 620 else "bottom"
    lim = f'<div class="limit"><b>!</b><span>{e(limit)}</span></div>' if limit else ""
    return (f'<img class="shot" src="{shot.as_uri()}">'
            f'<div class="spot" style="left:{x:.0f}px;top:{y:.0f}px;width:{w:.0f}px;height:{h:.0f}px"></div>'
            f'<div class="ring" style="left:{cx:.0f}px;top:{cy:.0f}px"></div>'
            f'<div class="cursor" style="left:{cx - 6:.0f}px;top:{cy - 4:.0f}px">{CURSOR}</div>'
            f'<div class="cap {cap_pos}"><div class="num">{num}</div><div class="eyebrow">{e(eyebrow)}</div>'
            f'<div class="title">{e(title)}</div><div class="why">{e(why)}</div>{lim}</div>')


def render(pages):
    if FRAMES.exists():
        shutil.rmtree(FRAMES)
    FRAMES.mkdir(parents=True)
    pngs = []
    for i, body in enumerate(pages):
        page = FRAMES / f"{i:02d}.html"
        page.write_text(f'<!doctype html><html lang="fr"><head><meta charset="utf-8"><style>{CSS}</style></head><body>{body}</body></html>',
                        encoding="utf-8")
        png = FRAMES / f"{i:02d}.png"
        subprocess.run([EDGE, "--headless=new", "--disable-gpu", "--no-first-run", f"--user-data-dir={WORK / 'edge-frames'}",
                        "--hide-scrollbars", "--allow-file-access-from-files", "--window-size=1920,1080",
                        "--force-device-scale-factor=1", "--virtual-time-budget=2500", f"--screenshot={png}", page.as_uri()],
                       check=True, capture_output=True, timeout=120)
        pngs.append(png)
    return pngs


# ---------- 4. Montage ----------

def assemble(pngs, voices_, music):
    durs = [max(LEAD + duration(v) + TAIL + FADE, 3.0) for v in voices_]
    fps = 30
    args = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error"]
    for png, d in zip(pngs, durs):
        args += ["-loop", "1", "-framerate", str(fps), "-t", f"{d:.3f}", "-i", str(png)]
    for v in voices_:
        args += ["-i", str(v)]
    args += ["-stream_loop", "-1", "-i", str(music)]
    n = len(pngs)
    f = [f"[{i}:v]format=yuv420p,setsar=1[v{i}]" for i in range(n)]
    last, off, starts = "v0", 0.0, [0.0]
    for i in range(1, n):
        off += durs[i - 1] - FADE
        starts.append(off)
        f.append(f"[{last}][v{i}]xfade=transition=fade:duration={FADE}:offset={off:.3f}[x{i}]")
        last = f"x{i}"
    total = starts[-1] + durs[-1]
    # Voix : chaque phrase calée sur le début de sa planche.
    for i in range(n):
        ms = int((starts[i] + LEAD) * 1000)
        f.append(f"[{n + i}:a]aresample=44100,adelay={ms}|{ms}[a{i}]")
    f.append("".join(f"[a{i}]" for i in range(n)) + f"amix=inputs={n}:normalize=0,volume=1.0[voice]")
    f.append("[voice]asplit=2[voice1][key]")
    # Musique : douce, baissée automatiquement quand la voix parle, fondu au début et à la fin.
    f.append(f"[{2 * n}:a]aresample=44100,volume=0.22,atrim=0:{total:.3f},afade=t=in:d=2,afade=t=out:st={total - 3:.3f}:d=3[mus]")
    f.append("[mus][key]sidechaincompress=threshold=0.03:ratio=5:attack=40:release=600[duck]")
    f.append("[voice1][duck]amix=inputs=2:normalize=0,alimiter=limit=0.95[aout]")
    args += ["-filter_complex", ";".join(f), "-map", f"[{last}]", "-map", "[aout]", "-c:v", "libx264", "-preset", "slow",
             "-crf", "19", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-t", f"{total:.3f}",
             "-movflags", "+faststart", str(OUT)]
    subprocess.run(args, check=True)
    log(f"Vidéo : {OUT} ({total:.0f} s, {OUT.stat().st_size / 1e6:.1f} Mo)")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--recapture", action="store_true")
    ap.add_argument("--voice")
    ap.add_argument("--preview", action="store_true", help="planches seulement, sans voix ni montage")
    args = ap.parse_args()
    if not shutil.which("ffmpeg"):
        sys.exit("FFmpeg introuvable : winget install Gyan.FFmpeg")
    music = sorted(MUSIC_DIR.glob("*.mp3"))
    if not music:
        sys.exit("Ajoute un morceau MP3 dans build/video/music/")
    capture(args.recapture)

    pages, lines, num = [card_html("intro")], [INTRO], 0
    for name, eyebrow, _, _, steps in SCENES:
        info = json.loads((RECTS / f"{name}.json").read_text(encoding="utf-8"))
        for (sel, title, why, limit, say), rect in zip(steps, info["rects"]):
            if not rect or rect[2] < 4 or rect[1] > info.get("h", 900) - 30:
                log(f"étape ignorée (élément absent ou hors écran) : {name} · {title}")
                continue
            num += 1
            pages.append(step_html(SHOTS / f"{name}.png", rect, num, eyebrow, title, why, limit, info.get("w", 1600)))
            lines.append(say)
    pages.append(card_html("outro"))
    lines.append(OUTRO)

    if args.preview:
        log(f"{len(render(pages))} planches dans {FRAMES}")
        return
    voice_id = args.voice or pick_voice()
    voices_ = speak(lines, voice_id)
    pngs = render(pages)
    log(f"{len(pngs)} planches")
    assemble(pngs, voices_, music[0])


if __name__ == "__main__":
    main()
