"""Voix off ElevenLabs pour la vidéo explicative.

La clé est lue dans la variable d'environnement ELEVENLABS_API_KEY (jamais affichée ni écrite dans un fichier).
    py -3 tools\\video\\voice.py voices      liste les voix féminines disponibles sur ton compte
"""

import json
import os
import sys
import urllib.error
import urllib.request

API = "https://api.elevenlabs.io/v1"
MODEL = "eleven_multilingual_v2"


def key():
    k = os.environ.get("ELEVENLABS_API_KEY")
    if not k and sys.platform == "win32":  # variable enregistrée pour le compte Windows, pas encore dans ce terminal
        import winreg
        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment") as h:
                k = winreg.QueryValueEx(h, "ELEVENLABS_API_KEY")[0]
        except OSError:
            k = None
    if not k:
        sys.exit("Clé ElevenLabs introuvable : lance tools\\video\\set_elevenlabs_key.ps1")
    return k.strip()


def request(path, body=None, accept="application/json"):
    req = urllib.request.Request(API + path, data=json.dumps(body).encode() if body is not None else None,
                                 headers={"xi-api-key": key(), "Content-Type": "application/json", "Accept": accept},
                                 method="POST" if body is not None else "GET")
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            return r.read()
    except urllib.error.HTTPError as e:
        detail = e.read().decode("utf-8", "replace")[:300]
        sys.exit(f"ElevenLabs a refusé la demande ({e.code}) : {detail}")


def voices():
    data = json.loads(request("/voices"))
    out = []
    for v in data.get("voices", []):
        labels = v.get("labels") or {}
        out.append({"id": v["voice_id"], "name": v.get("name"), "gender": labels.get("gender", ""),
                    "accent": labels.get("accent", ""), "language": labels.get("language", ""),
                    "category": v.get("category", ""), "desc": labels.get("description", "") or labels.get("descriptive", "")})
    return out


def synth_timed(text, voice_id, out_path, model="eleven_v3", stability=0.5):
    """Une seule prise, avec l'instant de chaque caractère (pour caler les images sur la voix)."""
    import base64
    body = {"text": text, "model_id": model, "language_code": "fr",
            "voice_settings": {"stability": stability, "similarity_boost": 0.75}}
    data = json.loads(request(f"/text-to-speech/{voice_id}/with-timestamps?output_format=mp3_44100_128", body))
    with open(out_path, "wb") as f:
        f.write(base64.b64decode(data["audio_base64"]))
    return data.get("alignment") or data.get("normalized_alignment")


def synth(text, voice_id, out_path, previous=None, following=None, model=None, settings=None):
    body = {"text": text, "model_id": model or MODEL, "language_code": "fr",
            "voice_settings": settings or {"stability": 0.5, "similarity_boost": 0.8, "style": 0.15, "use_speaker_boost": True}}
    if previous:
        body["previous_text"] = previous
    if following:
        body["next_text"] = following
    audio = request(f"/text-to-speech/{voice_id}?output_format=mp3_44100_128", body, accept="audio/mpeg")
    with open(out_path, "wb") as f:
        f.write(audio)


if __name__ == "__main__":
    if sys.argv[1:] == ["voices"]:
        for v in voices():
            if v["gender"] in ("female", ""):
                print(f'{v["name"]:<28} {v["gender"]:<7} {v["accent"]:<14} {v["language"]:<6} {v["category"]:<10} {v["desc"]}  [{v["id"]}]')
