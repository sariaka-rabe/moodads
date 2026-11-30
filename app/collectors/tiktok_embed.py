"""Vidéos récentes d'un compte TikTok public, via le lecteur officiel de profil.

TikTok fournit une page d'intégration publique (www.tiktok.com/embed/@compte),
prévue pour afficher un profil sur d'autres sites. Elle se charge normalement,
sans compte ni contournement, et contient les 12 dernières vidéos du compte :
texte, format, vues, couverture et fichier vidéo.
"""

import json
import re

from collectors import browser

HANDLE_RE = re.compile(r"^[A-Za-z0-9._]{2,24}$")


def clean_handle(value):
    value = (value or "").strip()
    m = re.search(r"tiktok\.com/@([\w.]+)", value)
    if m:
        value = m.group(1)
    value = value.lstrip("@").strip("/")
    if not HANDLE_RE.match(value):
        raise browser.SourceError("Nom de compte TikTok invalide. Exemple : @sephora")
    return value.lower()


def parse_count(text):
    """« 4194 », « 12.3K », « 1,2 M » → nombre entier."""
    m = re.fullmatch(r"\s*([\d.,]+)\s*([KMB])?\s*", text or "", re.I)
    if not m:
        return 0
    num = float(m.group(1).replace(",", "."))
    return int(num * {"K": 1e3, "M": 1e6, "B": 1e9}.get((m.group(2) or "").upper(), 1))


def video_stats(video_id, profile_dir):
    """J'aime, commentaires, partages et durée d'une vidéo, lus dans le lecteur officiel (embed/v2)."""
    if not re.fullmatch(r"\d{10,25}", video_id or ""):
        raise browser.SourceError("Vidéo TikTok invalide.")
    html = browser.fetch_page(f"https://www.tiktok.com/embed/v2/{video_id}", profile_dir,
                              timeout=60, budget_ms=6000, site="TikTok")
    # Les compteurs suivent les icônes cœur, bulle et flèche du lecteur, dans cet ordre.
    counts = re.findall(r"</svg><div>([\d.,]+\s?[KMB]?)</div></a>", html, re.I)
    if len(counts) < 3:
        raise browser.SourceError("TikTok n'a pas renvoyé les statistiques de cette vidéo.")
    dur = re.search(r"\d{2}:\d{2}/(\d{1,2}):(\d{2})", html)
    return {
        "id": video_id,
        "likes": parse_count(counts[0]),
        "comments": parse_count(counts[1]),
        "shares": parse_count(counts[2]),
        "duration": int(dur.group(1)) * 60 + int(dur.group(2)) if dur else 0,
    }


def creator(handle, profile_dir):
    handle = clean_handle(handle)
    html = browser.fetch_page(f"https://www.tiktok.com/embed/@{handle}", profile_dir,
                              timeout=60, budget_ms=7000, site="TikTok")
    m = re.search(r'<script[^>]*id="__FRONTITY_CONNECT_STATE__"[^>]*>(.*?)</script>', html, re.S)
    if not m:
        raise browser.SourceError("TikTok n'a pas renvoyé le profil (page modifiée ou accès refusé).")
    try:
        source = json.loads(m.group(1))["source"]["data"]
    except (ValueError, KeyError):
        raise browser.SourceError("Le profil TikTok est illisible.")
    page = next((v for k, v in source.items() if k.lower() == f"/embed/@{handle}" and isinstance(v, dict)), None)
    if not page or not page.get("userInfo"):
        raise browser.SourceError(f"Compte @{handle} introuvable sur TikTok.")
    u = page["userInfo"]
    if u.get("privateAccount"):
        raise browser.SourceError(f"Le compte @{handle} est privé.")
    user = {
        "handle": u.get("uniqueId") or handle,
        "nickname": u.get("nickname") or handle,
        "avatar": u.get("avatarThumbUrl") or "",
        "verified": bool(u.get("verified")),
        "followers": int(u.get("followerCount") or 0),
        "likes": int(u.get("heartCount") or 0),
        "bio": u.get("signature") or "",
    }
    videos = []
    for v in page.get("videoList") or []:
        if v.get("privateItem") or not v.get("id"):
            continue
        videos.append({
            "id": str(v["id"]),
            "desc": v.get("desc") or "",
            "width": int(v.get("width") or 0),
            "height": int(v.get("height") or 0),
            "cover": v.get("originCoverUrl") or v.get("coverUrl") or "",
            "play": v.get("playAddr") or "",
            "views": int(v.get("playCount") or 0),
            # L'identifiant d'une vidéo TikTok contient sa date de publication (secondes Unix sur les 32 bits de poids fort).
            "date": int(v["id"]) >> 32,
            "handle": user["handle"],
            "nickname": user["nickname"],
            "url": f"https://www.tiktok.com/@{user['handle']}/video/{v['id']}",
        })
    return {"user": user, "videos": videos}
