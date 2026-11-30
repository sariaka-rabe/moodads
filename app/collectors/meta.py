"""Collecteur Meta Ad Library (Facebook, Instagram) - sans compte.

Principe : Microsoft Edge (ou Google Chrome) ouvre la page publique de la
Meta Ad Library en mode invisible, avec un profil dédié à Moodads (jamais le
profil personnel de l'utilisateur). La page contient les données des pubs au
format JSON ; on les extrait directement, sans dépendre de la mise en page.

Limites connues :
- environ 30 pubs par recherche et par pays (la page n'en charge pas plus
  sans défilement) ;
- si Meta change sa page, l'extraction peut cesser de fonctionner.
"""

import json
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlencode

from collectors import browser

LIBRARY_URL = "https://www.facebook.com/ads/library/"
MEDIA_PARAM = {"video": "video", "image": "image", "meme": "meme", "all": "all"}
MetaError = browser.SourceError


# Ordre des résultats proposé par la Meta Ad Library :
# - « reach » : total des impressions, de la plus forte à la plus faible (ordre par défaut de Meta) ;
# - « recent » : pubs les plus récemment lancées d'abord.
ORDER_MODE = {"reach": "total_impressions", "recent": "relevancy_monthly_grouped"}


def build_url(query, country, media="all", order="reach"):
    params = {
        "active_status": "active",
        "ad_type": "all",
        "country": country,
        "q": query,
        "search_type": "keyword_unordered",
        "media_type": MEDIA_PARAM.get(media, "all"),
        "sort_data[mode]": ORDER_MODE.get(order, ORDER_MODE["reach"]),
        "sort_data[direction]": "desc",
    }
    return LIBRARY_URL + "?" + urlencode(params)


def fetch_page(url, profile_dir):
    return browser.fetch_page(url, profile_dir, timeout=75, site="la Meta Ad Library")


def parse_page(html):
    """Extrait les pubs du JSON intégré à la page."""
    decoder = json.JSONDecoder()
    marker = '"collated_results":'
    ads, pos = [], 0
    while True:
        i = html.find(marker, pos)
        if i < 0:
            break
        start = i + len(marker)
        try:
            items, end = decoder.raw_decode(html, start)
        except ValueError:
            pos = start
            continue
        if isinstance(items, list):
            ads.extend(a for a in items if isinstance(a, dict) and a.get("ad_archive_id"))
        pos = end
    total = None
    j = html.find('"search_results_connection":{"count":')
    if j >= 0:
        try:
            total, _ = decoder.raw_decode(html, j + len('"search_results_connection":{"count":'))
        except ValueError:
            total = None
    captcha = '"xfb_ad_library_is_captcha_required":true' in html
    return ads, total, captcha


def _first(items, *keys):
    for item in items or []:
        for key in keys:
            if item.get(key):
                return item[key]
    return ""


def normalize(ad, country, now=None):
    now = now or time.time()
    snap = ad.get("snapshot") or {}
    fmt = (snap.get("display_format") or "").upper()
    videos = snap.get("videos") or []
    images = snap.get("images") or []
    cards = snap.get("cards") or []

    video_url = _first(videos, "video_hd_url", "video_sd_url") or _first(cards, "video_hd_url", "video_sd_url")
    preview = (_first(videos, "video_preview_image_url") or _first(cards, "video_preview_image_url")
               or _first(images, "original_image_url", "resized_image_url")
               or _first(cards, "original_image_url", "resized_image_url"))
    image_url = (_first(images, "original_image_url", "resized_image_url")
                 or _first(cards, "original_image_url", "resized_image_url"))

    # DCO = créa dynamique (plusieurs variantes d'une même pub), pas un carrousel.
    if fmt in ("CAROUSEL", "DPA") or (fmt != "DCO" and len(cards) > 1):
        media_type = "carousel"
    elif video_url or fmt == "VIDEO":
        media_type = "video"
    else:
        media_type = "static"

    start = ad.get("start_date") or 0
    end = ad.get("end_date") or 0
    active = bool(ad.get("is_active"))
    ref = now if active or not end else end
    days = max(0, int((ref - start) // 86400)) if start else 0

    def clean(text):
        # Les pubs catalogue contiennent des modèles du type {{product.name}} : inutiles à afficher.
        text = str(text or "").strip()
        return "" if "{{" in text else text

    body = clean((snap.get("body") or {}).get("text"))
    title = clean(snap.get("title"))
    for card in cards:
        body = body or clean(card.get("body"))
        title = title or clean(card.get("title"))
    ad_id = str(ad.get("ad_archive_id"))
    # Chiffres publiés par Meta seulement pour certaines pubs (politiques, sociales) : sinon vides.
    impressions = ((ad.get("impressions_with_index") or {}).get("impressions_text")) or ""
    spend = ad.get("spend")
    if isinstance(spend, dict):
        spend = spend.get("text") or ""
    reach = ad.get("reach_estimate")
    if isinstance(reach, dict):
        lo, hi = reach.get("lower_bound"), reach.get("upper_bound")
        reach = f"{lo} – {hi}" if lo or hi else ""
    return {
        "id": ad_id,
        "source": "meta",
        "page_name": snap.get("page_name") or ad.get("page_name") or "",
        "page_logo": snap.get("page_profile_picture_url") or "",
        "title": title,
        "body": body,
        "cta": snap.get("cta_text") or "",
        "link_url": snap.get("link_url") or "",
        "caption": snap.get("caption") or "",
        "format": fmt,
        "media_type": media_type,
        "video_url": video_url,
        "image_url": image_url,
        "preview_url": preview,
        "cards_count": len(cards),
        "start_date": start,
        "end_date": end,
        "active": active,
        "days": days,
        "variants": int(ad.get("collation_count") or 1),
        "platforms": [p.title() for p in (ad.get("publisher_platform") or [])],
        "countries": [country],
        "library_url": f"{LIBRARY_URL}?id={ad_id}",
        "impressions_text": str(impressions or ""),
        "spend_text": str(spend or ""),
        "reach_text": str(reach or ""),
        "reach_rank": None,       # place dans le classement Meta par impressions (1 = la plus vue)
        "reach_country": "",
    }


def search_country(query, country, media, profile_dir, order="reach"):
    html = fetch_page(build_url(query, country, media, order), profile_dir)
    raw, total, captcha = parse_page(html)
    if captcha and not raw:
        raise MetaError("Meta demande une vérification anti-robot. Réessaie dans quelques minutes.")
    now = time.time()
    ads = [normalize(a, country, now) for a in raw]
    if order == "reach" and media == "all":
        # Meta renvoie les pubs triées par impressions : leur place sert d'indicateur de couverture.
        for i, ad in enumerate(ads, 1):
            ad["reach_rank"], ad["reach_country"] = i, country
    return ads, total


def search(query, countries, media, profiles_root, order="reach"):
    """Recherche dans plusieurs pays en parallèle (3 au maximum à la fois)."""
    results, totals, errors = {}, {}, []

    def run(country):
        return country, search_country(query, country, media, Path(profiles_root) / f"profile-{country}", order)

    with ThreadPoolExecutor(max_workers=min(3, len(countries))) as pool:
        futures = [pool.submit(run, c) for c in countries]
        for fut in futures:
            try:
                country, (ads, total) = fut.result()
            except MetaError as e:
                errors.append(str(e))
                continue
            except Exception as e:  # erreur imprévue sur un pays : on continue avec les autres
                errors.append(f"Erreur inattendue : {e}")
                continue
            totals[country] = total
            for ad in ads:
                if ad["id"] in results:
                    known = results[ad["id"]]
                    if country not in known["countries"]:
                        known["countries"].append(country)
                    if ad["reach_rank"] and (not known["reach_rank"] or ad["reach_rank"] < known["reach_rank"]):
                        known["reach_rank"], known["reach_country"] = ad["reach_rank"], ad["reach_country"]
                else:
                    results[ad["id"]] = ad
    return list(results.values()), totals, sorted(set(errors))
