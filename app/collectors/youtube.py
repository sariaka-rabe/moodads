"""Collecteur YouTube - vidéos populaires par pays (YouTube Data API v3).

YouTube a supprimé sa page publique « Tendances » : cette source demande une
clé API gratuite, créée avec un compte Google (console.cloud.google.com).
Les pubs YouTube, elles, passent par Google Ads Transparency (onglet Google).
"""

import json
import re
import urllib.error
import urllib.request
from datetime import datetime, timezone
from urllib.parse import urlencode

from collectors.browser import SourceError

API = "https://www.googleapis.com/youtube/v3/videos"
CATEGORIES = [("", "Toutes catégories"), ("10", "Musique"), ("17", "Sport"), ("20", "Jeux vidéo"),
              ("22", "People & blogs"), ("23", "Humour"), ("24", "Divertissement"), ("26", "Vie pratique & style"),
              ("28", "Science & technologie")]


def duration_seconds(iso):
    m = re.fullmatch(r"P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?", iso or "")
    if not m:
        return 0
    d, h, mi, s = (int(x or 0) for x in m.groups())
    return d * 86400 + h * 3600 + mi * 60 + s


def popular(api_key, country, category=""):
    if not api_key:
        raise SourceError("Ajoute ta clé YouTube Data API dans les Paramètres pour voir les vidéos populaires.")
    params = {"part": "snippet,statistics,contentDetails", "chart": "mostPopular",
              "regionCode": country, "maxResults": 50, "key": api_key}
    if category:
        params["videoCategoryId"] = category
    req = urllib.request.Request(f"{API}?{urlencode(params)}", headers={"Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        try:
            reason = json.loads(e.read().decode("utf-8"))["error"]["message"]
        except Exception:
            reason = f"erreur {e.code}"
        if e.code in (400, 403):
            raise SourceError(f"YouTube refuse la clé API ({reason}). Vérifie-la dans les Paramètres.")
        if e.code == 404:
            raise SourceError("YouTube ne propose pas de classement pour ce pays ou cette catégorie.")
        raise SourceError(f"YouTube a renvoyé une erreur : {reason}")
    except Exception:
        raise SourceError("Impossible de joindre YouTube. Vérifie ta connexion Internet.")

    now = datetime.now(timezone.utc)
    videos = []
    for item in data.get("items", []):
        sn, st = item.get("snippet", {}), item.get("statistics", {})
        thumbs = sn.get("thumbnails", {})
        thumb = (thumbs.get("maxres") or thumbs.get("high") or thumbs.get("medium") or {}).get("url", "")
        try:
            published = datetime.fromisoformat(sn.get("publishedAt", "").replace("Z", "+00:00"))
            days = max(0, (now - published).days)
        except ValueError:
            days = 0
        seconds = duration_seconds(item.get("contentDetails", {}).get("duration"))
        videos.append({
            "id": item.get("id"),
            "title": sn.get("title", ""),
            "channel": sn.get("channelTitle", ""),
            "thumbnail": thumb,
            "views": int(st.get("viewCount", 0) or 0),
            "likes": int(st.get("likeCount", 0) or 0),
            "days": days,
            "seconds": seconds,
            "short": 0 < seconds <= 60,
            "url": f"https://www.youtube.com/watch?v={item.get('id')}",
        })
    return videos
