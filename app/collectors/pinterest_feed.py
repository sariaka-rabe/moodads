"""Épingles Pinterest récentes via les flux RSS officiels, et mots-clés associés.

- Flux RSS : Pinterest publie pour chaque compte public (et chaque tableau public)
  un flux RSS des 25 dernières épingles : www.pinterest.com/<compte>/feed.rss
  et www.pinterest.com/<compte>/<tableau>.rss. Aucun compte n'est nécessaire.
- La recherche d'épingles par mot-clé demande une connexion Pinterest : elle
  n'est pas récupérée. La page de recherche publique donne en revanche les
  mots-clés associés (suggestions affichées en haut des résultats).
"""

import email.utils
import html as htmllib
import json
import re
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
from urllib.parse import quote

from collectors import browser

UA = "Mozilla/5.0 (compatible; Moodads/1.0; usage personnel)"
TARGET_RE = re.compile(r"^[a-z0-9_]{2,40}(/[a-z0-9_-]{1,80})?$")


def clean_target(value):
    """Accepte « compte », « compte/tableau » ou un lien de profil ou de tableau."""
    value = (value or "").strip()
    m = re.search(r"pinterest\.[a-z.]+/([^?#]+)", value, re.I)
    if m:
        value = m.group(1)
    value = value.strip("/").lstrip("@").lower()
    parts = [p for p in value.split("/") if p][:2]
    value = "/".join(parts)
    if not TARGET_RE.match(value) or parts[0] in ("pin", "search", "ideas", "today"):
        raise browser.SourceError("Indique un compte (ex. sephorafrance) ou un tableau (ex. compte/nom-du-tableau).")
    return value


def big_image(url, size="736x"):
    return re.sub(r"/(\d+x|originals)/", f"/{size}/", url, count=1) if url else ""


def feed(target):
    target = clean_target(target)
    url = (f"https://www.pinterest.com/{target}/feed.rss" if "/" not in target
           else f"https://www.pinterest.com/{target}.rss")
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    try:
        with urllib.request.urlopen(req, timeout=25) as resp:
            raw = resp.read()
    except urllib.error.HTTPError as e:
        if e.code == 404:
            raise browser.SourceError(f"« {target} » est introuvable sur Pinterest.")
        raise browser.SourceError(f"Pinterest a renvoyé une erreur ({e.code}).")
    except Exception:
        raise browser.SourceError("Impossible de joindre Pinterest. Vérifie ta connexion Internet.")
    try:
        root = ET.fromstring(raw)
    except ET.ParseError:
        raise browser.SourceError("Le flux Pinterest est illisible.")
    channel = root.find("channel")
    pins = []
    for item in (channel.findall("item") if channel is not None else []):
        link = (item.findtext("link") or "").strip()
        m = re.search(r"/pin/(\d+)", link)
        if not m:
            continue
        desc_html = item.findtext("description") or ""
        img = re.search(r'src="([^"]+)"', desc_html)
        text = htmllib.unescape(re.sub(r"<[^>]+>", " ", desc_html)).strip()
        title = htmllib.unescape(item.findtext("title") or "").strip()
        try:
            ts = email.utils.parsedate_to_datetime(item.findtext("pubDate") or "").timestamp()
        except (TypeError, ValueError):
            ts = 0
        pins.append({
            "id": m.group(1),
            "title": title,
            "desc": re.sub(r"\s+", " ", text)[:500],
            "image": big_image(img.group(1)) if img else "",
            "url": f"https://www.pinterest.com/pin/{m.group(1)}/",
            "date": ts,
            "source": target,
        })
    if not pins:
        raise browser.SourceError(f"« {target} » n'a pas d'épingles publiques récentes.")
    return {"target": target, "title": htmllib.unescape(channel.findtext("title") or target), "pins": pins}


def is_logged_in(html):
    return bool(re.search(r'"is_?[aA]uthenticated"\s*:\s*true', html))


def _first_url(obj, *keys):
    for key in keys:
        val = obj.get(key)
        if isinstance(val, dict) and val.get("url"):
            return val["url"]
        if isinstance(val, str) and val.startswith("https://"):
            return val
    return ""


def parse_search(html, query):
    """Épingles d'une page de recherche Pinterest (session connectée)."""
    found = {}

    def add(pin_id, image, title, desc, pinner):
        if pin_id and image and pin_id not in found:
            found[pin_id] = {
                "id": pin_id, "title": htmllib.unescape(title or "").strip()[:300],
                "desc": htmllib.unescape(desc or "").strip()[:500], "image": big_image(image),
                "url": f"https://www.pinterest.com/pin/{pin_id}/", "date": 0,
                "source": pinner or f"« {query} »",
            }

    def walk(o, depth=0):
        if depth > 40:
            return
        if isinstance(o, dict):
            pid = str(o.get("id") or o.get("entityId") or "")
            if re.fullmatch(r"\d{6,25}", pid):
                images = o.get("images") if isinstance(o.get("images"), dict) else {}
                image = (_first_url(images, "736x", "474x", "orig", "236x")
                         or _first_url(o, "imageSpec_736x", "imageSpec_474x", "imageSpec_orig", "imageLargeUrl", "image_large_url"))
                if image and "pinimg.com" in image:
                    pinner = o.get("pinner") or {}
                    add(pid, image, o.get("grid_title") or o.get("gridTitle") or o.get("title"),
                        o.get("description") or o.get("closeup_unified_description"),
                        pinner.get("username") if isinstance(pinner, dict) else "")
            for v in o.values():
                walk(v, depth + 1)
        elif isinstance(o, list):
            for v in o:
                walk(v, depth + 1)

    for m in re.finditer(r'<script[^>]*type="application/json"[^>]*>(.*?)</script>', html, re.S):
        try:
            walk(json.loads(m.group(1)))
        except ValueError:
            continue
    # Repli : épingles affichées dans la page (lien /pin/… contenant une image).
    for m in re.finditer(r'<a[^>]+href="/pin/(\d+)/?"[^>]*>(.*?)</a>', html, re.S):
        img = re.search(r'<img[^>]+src="(https://i\.pinimg\.com/[^"]+)"[^>]*?(?:alt="([^"]*)")?', m.group(2))
        if img:
            add(m.group(1), img.group(1), img.group(2) or "", "", "")
    return list(found.values())


def related(query, profile_dir):
    """Mots-clés associés proposés par la page de recherche publique de Pinterest."""
    from collectors import pinterest
    html = browser.fetch_page(f"https://www.pinterest.com/search/pins/?q={quote(query)}", profile_dir,
                              timeout=60, budget_ms=7000, site="Pinterest")
    lines = pinterest.page_lines(html)
    try:
        start = lines.index("Rechercher") + 1
        end = lines.index("Filtres", start)
    except ValueError:
        return []
    # « Moins d'IA » / « Plus d'IA » sont des boutons de Pinterest, pas des mots-clés.
    words = [w for w in lines[start:end] if 1 < len(w) < 40 and not re.match(r"^(moins|plus|less|more) d", w, re.I)]
    return list(dict.fromkeys(words))[:24]
