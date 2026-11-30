"""Ajout automatique par lien.

TikTok et YouTube publient une interface officielle « oEmbed » : à partir d'un
lien public, elle renvoie le titre, l'auteur et la miniature, sans compte et
sans contourner aucune protection. Pour les autres sites, on garde le lien et
on déduit la plateforme de l'adresse.
"""

import json
import re
import unicodedata
import urllib.error
import urllib.request
from urllib.parse import parse_qs, urlencode, urlparse

from collectors.browser import SourceError

UA = "Mozilla/5.0 (compatible; Moodads/1.0; usage personnel)"
OEMBED = {
    "TikTok": "https://www.tiktok.com/oembed",
    "YouTube": "https://www.youtube.com/oembed",
}

PLATFORM_HOSTS = [
    (r"(^|\.)tiktok\.com$", "TikTok"),
    (r"(^|\.)(youtube\.com|youtu\.be)$", "YouTube"),
    (r"(^|\.)instagram\.com$", "Instagram"),
    (r"(^|\.)(facebook\.com|fb\.watch)$", "Facebook"),
    (r"(^|\.)pinterest\.[a-z.]+$|(^|\.)pin\.it$", "Pinterest"),
    (r"(^|\.)linkedin\.com$", "LinkedIn"),
    (r"(^|\.)snapchat\.com$", "Snapchat"),
    (r"(^|\.)google\.[a-z.]+$", "Google"),
]


def find_urls(text):
    return list(dict.fromkeys(re.findall(r"https?://[^\s<>\"']+", text or "")))


def platform_of(url):
    host = (urlparse(url).hostname or "").lower()
    for pattern, name in PLATFORM_HOSTS:
        if re.search(pattern, host):
            return name
    return "Autre"


def resolve_short(url):
    """Suit la redirection des liens courts (vm.tiktok.com, youtu.be…) pour obtenir l'adresse finale."""
    req = urllib.request.Request(url, headers={"User-Agent": UA}, method="HEAD")
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            return resp.geturl()
    except Exception:
        return url


def tiktok_id(url):
    m = re.search(r"/(video|photo)/(\d{10,25})", url)
    return (m.group(2), m.group(1)) if m else (None, None)


def youtube_id(url):
    p = urlparse(url)
    if (p.hostname or "").endswith("youtu.be"):
        return p.path.strip("/").split("/")[0] or None
    if "/shorts/" in p.path:
        return p.path.split("/shorts/")[1].split("/")[0] or None
    return parse_qs(p.query).get("v", [None])[0]


def oembed(platform, url):
    params = {"url": url}
    if platform == "YouTube":
        params["format"] = "json"
    req = urllib.request.Request(f"{OEMBED[platform]}?{urlencode(params)}", headers={"User-Agent": UA})
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        if e.code in (400, 401, 403, 404):
            raise SourceError(f"{platform} ne donne pas d'aperçu pour ce lien (vidéo privée, supprimée ou lien invalide).")
        raise SourceError(f"{platform} a renvoyé une erreur ({e.code}).")
    except Exception:
        raise SourceError(f"Impossible de joindre {platform}. Vérifie ta connexion Internet.")


def handle_from_url(url):
    m = re.search(r"/@([\w.\-]+)", url)
    return f"@{m.group(1)}" if m else ""


def describe(url):
    """Renvoie les informations d'un lien, prêtes à enregistrer."""
    if re.search(r"(vm|vt)\.tiktok\.com|tiktok\.com/t/|youtu\.be|pin\.it", url):
        url = resolve_short(url)
    platform = platform_of(url)
    info = {"url": url, "platform": platform, "external_id": "", "title": "", "author": "",
            "thumbnail": "", "thumb_w": 0, "thumb_h": 0, "media_type": "static", "embed_id": ""}

    if platform == "TikTok":
        vid, kind = tiktok_id(url)
        data = oembed("TikTok", url)
        vid = vid or str(data.get("embed_product_id") or "") or None
        info.update({
            "external_id": f"tiktok:{vid}" if vid else "",
            "embed_id": vid or "",
            "title": (data.get("title") or "").strip(),
            "author": data.get("author_name") or handle_from_url(url),
            "thumbnail": data.get("thumbnail_url") or "",
            "thumb_w": int(data.get("thumbnail_width") or 0), "thumb_h": int(data.get("thumbnail_height") or 0),
            "media_type": "carousel" if kind == "photo" else "video",
        })
    elif platform == "YouTube":
        vid = youtube_id(url)
        data = oembed("YouTube", url)
        short = "/shorts/" in url
        info.update({
            "external_id": f"youtube:{vid}" if vid else "",
            "embed_id": vid or "",
            "title": data.get("title") or "",
            "author": data.get("author_name") or "",
            "thumbnail": (f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg" if vid else data.get("thumbnail_url") or ""),
            "thumb_w": 0 if short else int(data.get("thumbnail_width") or 0),
            "thumb_h": 0 if short else int(data.get("thumbnail_height") or 0),
            "media_type": "video",
            "short": short,
        })
    else:
        info["author"] = handle_from_url(url)
    return info


# ---------- Tags automatiques ----------

def _norm(text):
    text = unicodedata.normalize("NFKD", (text or "").lower())
    return "".join(c for c in text if not unicodedata.combining(c))


# Mots-clés (sans accents) → nom du tag par défaut.
TAG_RULES = {
    "Question": [r"^\s*(pourquoi|comment|saviez|tu savais|did you know|why|how)\b", r"\?\s*$"],
    "Problème / solution": [r"\bprobleme", r"\bsolution", r"\bmarre de", r"\bfini les\b", r"\bproblem"],
    "Avant / après": [r"\bavant\b.*\bapres\b", r"\bbefore\b.*\bafter\b", r"\btransformation", r"#?beforeandafter"],
    "Chiffre choc": [r"\d+\s?%", r"\bx\d+\b", r"\d+\s?(millions?|milliards?)\b", r"\d+\s?(k|m)\s?(vues|views|abonnes|clients|ventes)"],
    "Témoignage": [r"\bavis\b", r"\breview", r"\btemoignage", r"\bj'?ai (teste|essaye)", r"\bi tried\b", r"\bhonest"],
    "Démo produit": [r"\bdemo\b", r"\btuto", r"\bhow to use\b", r"\bcomment utiliser", r"\bmode d'emploi"],
    "POV": [r"\bpov\b"],
    "Unboxing": [r"\bunboxing", r"\bdeballage", r"\bhaul\b"],
    "Prix / promo": [r"\bpromo", r"\bsoldes?\b", r"-\s?\d+\s?%", r"\boffre\b", r"\bcode\b", r"black ?friday", r"\bdiscount", r"\bsale\b", r"\bgratuit", r"\bfree\b"],
    "Urgence / rareté": [r"\bderniere chance", r"\blimited", r"\bstock\b", r"\bseulement aujourd", r"\bvite\b", r"\bdrop\b"],
    "Preuve sociale": [r"\bviral", r"\bbest-?seller", r"tiktokmademebuyit", r"\btout le monde\b", r"\b5 etoiles"],
    "Gain de temps": [r"\ben \d+ ?(min|secondes?)", r"\brapide", r"\bhack\b", r"\bastuce", r"\bquick\b", r"lifehack"],
    "Comparaison": [r"\bvs\.?\b", r"\bversus\b", r"\bcompar"],
    "Storytelling": [r"\bstorytime", r"\bhistoire\b", r"\bquand j'?ai\b", r"\bwhen i\b"],
    "UGC face caméra": [r"\bugc\b", r"\bgrwm\b", r"get ready with me", r"\bstorytime"],
    "Meme / humour": [r"\bmeme", r"\bhumour", r"\bdrole\b", r"\bfunny\b", r"\blol\b", "\U0001F602", "\U0001F923"],
    "Lifestyle": [r"\blifestyle", r"\bvlog\b", r"day in my life", r"\bmorning routine"],
    "Beauté": [r"skin ?care", r"\bmake ?up\b", r"\bmaquillage", r"\bserum", r"\bpeau\b", r"\bbeaute", r"\bbeauty", r"\bcosmetique", r"\bsoin", r"\bparfum"],
    "Mode": [r"\boutfit", r"\bfashion", r"\bmode\b", r"\btenue", r"\bootd\b", r"\bsneakers?", r"\bvetement"],
    "Maison": [r"\bdeco\b", r"\bdecoration", r"\bhome ?decor", r"\bmaison\b", r"\binterieur"],
    "Food": [r"\brecette", r"\brecipe", r"\bfood\b", r"\bcuisine\b", r"\bmiam\b", r"\bfoodtok"],
    "Tech": [r"\btech\b", r"\biphone", r"\bgadget", r"\bapplication\b", r"intelligence artificielle", r"\bchatgpt", r"\bandroid"],
    "Sport": [r"\bsport", r"\bfitness", r"\bgym\b", r"\bworkout", r"\brunning", r"\bmusculation"],
}


def auto_tags(text):
    """Noms des tags par défaut qui correspondent au texte (titre, hashtags)."""
    t = _norm(text)
    found = []
    for tag, patterns in TAG_RULES.items():
        if any(re.search(p, t) for p in patterns):
            found.append(tag)
    return found


def hashtags(text):
    return list(dict.fromkeys(re.findall(r"#[\wÀ-ɏ]+", text or "")))
