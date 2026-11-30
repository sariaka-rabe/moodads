"""Version courte (~60 s) du tutoriel Moodads : une seule prise de voix, images calées sur la voix.

    py -3 tools\\video\\make_short.py --voice VOICE_ID [--model eleven_v3]

Réutilise les captures et positions de make_tutorial.py (lance-le une fois avant, ou --preview).
La voix est enregistrée d'un seul tenant (intonation naturelle) ; ElevenLabs renvoie l'instant de chaque
caractère, ce qui permet de changer d'image exactement quand la phrase suivante commence.
Résultat : build/video/moodads-60s.mp4
"""

import argparse
import hashlib
import json
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import make_tutorial as T  # noqa: E402
import voice  # noqa: E402

OUT = T.WORK / "moodads-60s.mp4"
FADE = 0.35
HEAD = 0.5   # silence avant la voix
TAILS = 1.2  # musique seule après la dernière phrase

# (écran, n° d'étape dans make_tutorial.SCENES, titre, pourquoi, limite, phrase dite) — None = carte intro/fin
STEPS = [
    (None, "intro", None, None, None,
     "Tu cherches de l'inspiration pour tes pubs ? Moodads réunit Meta, TikTok, Pinterest et Google au même endroit."),
    ("meta", 1, "Tape une marque", "Puis choisis ton pays et lance la recherche", None,
     "Sur Meta, tape une marque, choisis ton pays, et lance la recherche."),
    ("meta", 3, "Trie les résultats", "« Plus de couverture » = les plus vues · « Plus récentes » = les nouveautés", None,
     "Trie par couverture pour voir les pubs les plus vues, ou par date pour les nouveautés."),
    ("meta", 4, "Repère les pubs performantes", "Plus de 30 jours de diffusion = elle rapporte", None,
     "Une pub qui tourne depuis plus de trente jours ? Elle est marquée performante."),
    ("tiktok", 0, "Suis des comptes TikTok", "Leurs dernières vidéos forment ton moodboard",
     "Pas de recherche automatique sur tout TikTok",
     "Sur TikTok, suis des comptes : leurs dernières vidéos forment ton moodboard."),
    ("tiktok-fiche", 0, "Les stats de chaque vidéo", "Vues, j'aime, commentaires, partages", None,
     "Clique sur une vidéo pour voir ses vues, ses likes et ses partages."),
    ("pinterest", 1, "Pinterest : suis des comptes ou des tableaux", "Leurs nouvelles épingles arrivent dans ton moodboard", None,
     "Sur Pinterest, suis des comptes ou des tableaux : leurs nouvelles épingles arrivent dans ton moodboard."),
    ("pinterest", 0, "Cherche par mot-clé", "Mode connecté (optionnel) : tu te connectes toi-même à Pinterest",
     "Sans connexion, le mot-clé cherche dans tes comptes suivis",
     "Pour chercher sur tout Pinterest par mot-clé, active le mode connecté. Tu te connectes toi-même, en toute sécurité."),
    ("google", 0, "Google : tape le site de la marque", "Toutes ses pubs : texte, image, YouTube", None,
     "Pour Google, tape simplement le site de la marque."),
    ("google-fiche", 0, "Dates et audience", "Période de diffusion, format, thème",
     "Audience publiée seulement dans l'Union européenne",
     "Chaque pub affiche ses dates de diffusion. L'audience, elle, n'est publiée qu'en Europe."),
    ("bibliotheque", 0, "Range tes trouvailles", "Dossiers par client ou projet · Ctrl + V pour ajouter", None,
     "Ensuite, range tes trouvailles dans des dossiers, ou colle un lien avec Contrôle V."),
    ("tendances", 1, "Ce qui marche vraiment", "Annonceurs et boutons d'action des pubs performantes", None,
     "Et dans Tendances, découvre ce qui marche vraiment."),
    (None, "outro", None, None, None, "Le lien de la démo est juste ici. À toi de jouer !"),
]


def scene(name):
    return next(s for s in T.SCENES if s[0] == name)


def build_pages():
    pages, num = [], 0
    for name, idx, title, why, limit, _ in STEPS:
        if name is None:
            pages.append(T.card_html(idx))
            continue
        _, eyebrow, *_ = scene(name)
        info = json.loads((T.RECTS / f"{name}.json").read_text(encoding="utf-8"))
        rect = info["rects"][idx]
        if not rect:
            sys.exit(f"Position manquante : {name} étape {idx}. Relance make_tutorial.py --preview.")
        num += 1
        pages.append(T.step_html(T.SHOTS / f"{name}.png", rect, num, eyebrow, title, why, limit, info.get("w", 1600)))
    return pages


def record(voice_id, model):
    T.AUDIO.mkdir(parents=True, exist_ok=True)
    text = " ".join(s[-1] for s in STEPS)
    h = hashlib.sha1(f"{voice_id}|{model}|{text}".encode()).hexdigest()[:12]
    mp3, aj = T.AUDIO / f"short-{h}.mp3", T.AUDIO / f"short-{h}.json"
    if not (mp3.exists() and aj.exists()):
        align = voice.synth_timed(text, voice_id, mp3, model=model)
        aj.write_text(json.dumps(align), encoding="utf-8")
        T.log("voix enregistrée")
    align = json.loads(aj.read_text(encoding="utf-8"))
    starts, pos = [], 0
    chars, times = align["characters"], align["character_start_times_seconds"]
    joined = "".join(chars)
    for s in STEPS:
        i = joined.find(s[-1][:12], pos)
        if i < 0:
            sys.exit("Impossible de caler la voix sur le texte.")
        starts.append(times[i])
        pos = i + len(s[-1])
    return mp3, starts, T.duration(mp3)


def assemble(pngs, mp3, starts, vlen, music):
    # Planche i affichée de (début de sa phrase) à (début de la suivante), décalées du silence initial.
    bounds = [0.0] + [HEAD + t - 0.15 for t in starts[1:]] + [HEAD + vlen + TAILS]
    durs = [bounds[i + 1] - bounds[i] + (FADE if i < len(pngs) - 1 else 0) for i in range(len(pngs))]
    total = bounds[-1]
    args = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error"]
    for png, d in zip(pngs, durs):
        args += ["-loop", "1", "-framerate", "30", "-t", f"{d:.3f}", "-i", str(png)]
    n = len(pngs)
    args += ["-i", str(mp3), "-stream_loop", "-1", "-i", str(music)]
    f = [f"[{i}:v]format=yuv420p,setsar=1[v{i}]" for i in range(n)]
    last = "v0"
    for i in range(1, n):
        f.append(f"[{last}][v{i}]xfade=transition=fade:duration={FADE}:offset={bounds[i]:.3f}[x{i}]")
        last = f"x{i}"
    ms = int(HEAD * 1000)
    f.append(f"[{n}:a]aresample=44100,adelay={ms}|{ms},apad[voice]")
    f.append("[voice]asplit=2[voice1][key]")
    f.append(f"[{n + 1}:a]aresample=44100,volume=0.22,atrim=0:{total:.3f},afade=t=in:d=1.5,"
             f"afade=t=out:st={total - 2.5:.3f}:d=2.5[mus]")
    f.append("[mus][key]sidechaincompress=threshold=0.03:ratio=5:attack=40:release=600[duck]")
    f.append("[voice1][duck]amix=inputs=2:normalize=0:duration=shortest,alimiter=limit=0.95[aout]")
    args += ["-filter_complex", ";".join(f), "-map", f"[{last}]", "-map", "[aout]", "-c:v", "libx264", "-preset", "slow",
             "-crf", "19", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-t", f"{total:.3f}",
             "-movflags", "+faststart", str(OUT)]
    subprocess.run(args, check=True)
    T.log(f"Vidéo : {OUT} ({total:.0f} s, {OUT.stat().st_size / 1e6:.1f} Mo)")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--voice", required=True)
    ap.add_argument("--model", default="eleven_v3")
    args = ap.parse_args()
    music = sorted(T.MUSIC_DIR.glob("*.mp3"))[0]
    mp3, starts, vlen = record(args.voice, args.model)
    T.FRAMES = T.WORK / "short-frames"
    pngs = T.render(build_pages())
    assemble(pngs, mp3, starts, vlen, music)


if __name__ == "__main__":
    main()
