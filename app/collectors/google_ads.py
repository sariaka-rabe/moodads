"""Collecteur Google Ads Transparency Center - sans compte.

On cherche par site web (ex. nike.com) : Google liste les comptes annonceurs
qui renvoient vers ce domaine. On charge ensuite la page de l'annonceur
principal, avec environ 80 pubs (Search, Display, YouTube…).
Seules certaines pubs ont une image d'aperçu récupérable ; les autres
s'ouvrent sur le site de Google.
"""

import html as htmllib
import re
from collections import Counter
from urllib.parse import urlencode

from collectors import browser

BASE = "https://adstransparency.google.com"
PLATFORMS = {"all": None, "youtube": "YOUTUBE"}


def clean_domain(value):
    value = (value or "").strip().lower()
    value = re.sub(r"^https?://", "", value).split("/")[0]
    value = value.removeprefix("www.")
    if not re.fullmatch(r"[a-z0-9-]+(\.[a-z0-9-]+)+", value):
        raise browser.SourceError("Indique le site web de la marque, par exemple nike.com.")
    return value


def parse_creatives(html):
    creatives, seen = [], set()
    for block in re.findall(r"<creative-preview\b.*?</creative-preview>", html, flags=re.S):
        block = re.sub(r"<script.*?</script>", "", block, flags=re.S)
        link = re.search(r'href="/advertiser/(AR\d+)/creative/(CR\d+)', block)
        if not link or link.group(2) in seen:
            continue
        seen.add(link.group(2))
        img = re.search(r'<img[^>]+src="(https://tpc\.googlesyndication\.com/[^"]+)"', block)
        words = [htmllib.unescape(t).strip() for t in re.sub(r"<[^>]+>", "\n", block).splitlines()]
        words = [w for w in words if w and w not in ("Validé", "Verified")]
        creatives.append({
            "id": link.group(2),
            "advertiser_id": link.group(1),
            "advertiser_name": words[0] if words else "",
            "image_url": htmllib.unescape(img.group(1)) if img else "",
        })
    return creatives


def advertisers_from(html, creatives):
    counts = Counter(re.findall(r'href="/advertiser/(AR\d+)', html))
    names = {}
    for c in creatives:
        names.setdefault(c["advertiser_id"], c["advertiser_name"])
    return [{"id": a, "name": names.get(a, ""), "weight": n} for a, n in counts.most_common()]


def total_label(html):
    m = re.search(r"~?\s*([\d.,]+)(?:&nbsp;|\s)*(k|M)?(?:&nbsp;|\s)*annonces", html)
    if not m:
        return ""
    return htmllib.unescape(m.group(0)).replace("\xa0", " ").strip()


def page_url(path, country, platform):
    params = {"region": country}
    if PLATFORMS.get(platform):
        params["platform"] = PLATFORMS[platform]
    return f"{BASE}{path}?{urlencode(params)}"


def advertiser(adv_id, country, platform, profile_dir):
    if not re.fullmatch(r"AR\d{5,30}", adv_id or ""):
        raise browser.SourceError("Identifiant d'annonceur invalide.")
    html = browser.fetch_page(page_url(f"/advertiser/{adv_id}", country, platform), profile_dir,
                              timeout=120, budget_ms=12000, site="Google Ads Transparency")
    creatives = parse_creatives(html)
    for c in creatives:
        c["url"] = page_url(f"/advertiser/{c['advertiser_id']}/creative/{c['id']}", country, platform)
    name = next((c["advertiser_name"] for c in creatives if c["advertiser_id"] == adv_id), "")
    return {"advertiser": {"id": adv_id, "name": name}, "creatives": creatives,
            "total_label": total_label(html), "page_url": page_url(f"/advertiser/{adv_id}", country, platform)}


MONTHS_FR = {"janv.": 1, "févr.": 2, "mars": 3, "avr.": 4, "mai": 5, "juin": 6, "juil.": 7, "août": 8,
             "sept.": 9, "oct.": 10, "nov.": 11, "déc.": 12}
AUDIENCE_CATEGORIES = ("Informations démographiques", "Emplacements géographiques", "Signaux contextuels",
                       "Mots clés", "Sujets", "Centres d'intérêt", "Listes de clients", "Audiences")


def parse_fr_date(text):
    """« 14 nov. 2025 » → « 2025-11-14 » (vide si illisible)."""
    m = re.search(r"(\d{1,2})\s+([a-zéû.]+)\s+(\d{4})", text or "", re.I)
    if not m or m.group(2).lower() not in MONTHS_FR:
        return ""
    return f"{m.group(3)}-{MONTHS_FR[m.group(2).lower()]:02d}-{int(m.group(1)):02d}"


def creative_details(adv_id, creative_id, country, profile_dir):
    """Infos publiques d'une pub : dates, format, thème, payeur, diffusions, audience."""
    if not re.fullmatch(r"AR\d{5,30}", adv_id or "") or not re.fullmatch(r"CR\d{5,30}", creative_id or ""):
        raise browser.SourceError("Pub Google invalide.")
    url = page_url(f"/advertiser/{adv_id}/creative/{creative_id}", country, "all")
    html = browser.fetch_page(url, profile_dir, timeout=120, budget_ms=12000, site="Google Ads Transparency")
    from collectors.pinterest import page_lines  # même extraction de texte
    lines = page_lines(html)
    # La fiche commence au second titre « Détails de l'annonce ».
    starts = [i for i, l in enumerate(lines) if l == "Détails de l'annonce"]
    body = lines[starts[-1]:] if starts else lines

    def value(label):
        for i, l in enumerate(body[:-1]):
            if l == label and body[i + 1].startswith(":"):
                return body[i + 1].lstrip(": ").strip()
        return ""

    def head_value(label):
        for i, l in enumerate(lines[:-1]):
            if l == label and lines[i + 1].startswith(":"):
                return lines[i + 1].lstrip(": ").strip()
        return ""

    impressions = ""
    for i, l in enumerate(body):
        if l.startswith("Il est possible qu'un utilisateur") and i + 1 < len(body):
            impressions = body[i + 1]
            break
    period = next((l for l in body if l.startswith("Plage de fois")), "")
    variants = next((l for l in body if re.match(r"^\d+ sur \d+ variantes?$", l)), "")
    removed = sum(1 for l in body if l.startswith("Supprimé pour non-respect"))

    audience = []
    try:
        k = body.index("Key")
        tail = body[k:]
        end = next((j for j, l in enumerate(tail) if l.startswith("Voir des exemples") or l.startswith("Voir plus d'annonces")), len(tail))
        markers = []
        for l in tail[1:end]:
            if l in ("add", "remove"):
                markers.append(l)
            elif l in AUDIENCE_CATEGORIES:
                status = ("inclus et exclus" if {"add", "remove"} <= set(markers)
                          else "exclus" if markers == ["remove"] else "inclus")
                audience.append({"category": l, "status": status})
                markers = []
            else:
                markers = []
    except ValueError:
        pass

    first, last = value("Première diffusion"), value("Dernière diffusion")
    if not (first or last or value("Format")):
        raise browser.SourceError("Google n'a pas renvoyé le détail de cette pub (pub retirée ou page modifiée).")
    return {
        "id": creative_id, "advertiser_id": adv_id,
        "location_served": next((l.split(":", 1)[1].strip() for l in body if l.startswith("Emplacement de diffusion")), ""),
        "first_shown": first, "last_shown": last,
        "first_date": parse_fr_date(first), "last_date": parse_fr_date(last),
        "theme": value("Thème (libellé ajouté par Google)"), "format": value("Format"),
        "paid_by": value("Annonce financée par"),
        "legal_name": head_value("Nom légal"), "advertiser_country": head_value("Localisation"),
        "verified": "L'identité de l'annonceur a été validée" in lines,
        "impressions": impressions, "impressions_period": period,
        "variants": variants, "removed_variants": removed, "audience": audience,
        "url": url,
    }


def search(domain, country, platform, profile_dir):
    domain = clean_domain(domain)
    url = f"{BASE}/?{urlencode({'region': country, 'domain': domain})}"
    html = browser.fetch_page(url, profile_dir, timeout=90, budget_ms=9000, site="Google Ads Transparency")
    first = parse_creatives(html)
    advertisers = advertisers_from(html, first)
    if not advertisers:
        raise browser.SourceError(f"Aucune pub Google trouvée pour {domain} dans ce pays.")
    result = advertiser(advertisers[0]["id"], country, platform, profile_dir)
    for a in advertisers:
        if not a["name"] and a["id"] == result["advertiser"]["id"]:
            a["name"] = result["advertiser"]["name"]
    result.update({"domain": domain, "advertisers": advertisers, "domain_total": total_label(html)})
    return result
