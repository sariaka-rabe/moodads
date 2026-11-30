"""Collecteur Pinterest Trends - sans compte.

La page publique trends.pinterest.com affiche, par pays et sans connexion :
- les tendances à la une du mois ;
- les 5 mots-clés en plus forte hausse (variation hebdomadaire, mensuelle, annuelle) ;
- les thèmes de Pinterest Predicts.
La liste complète demande un compte Pinterest : elle n'est pas récupérée.
"""

import html as htmllib
import re

from collectors import browser

COUNTRIES = ["AR", "AT", "AU", "BE", "BR", "CA", "CH", "CL", "CO", "DE", "DK", "ES", "FI", "FR",
             "GB", "IE", "IT", "JP", "LU", "MX", "NL", "NO", "NZ", "PT", "SE", "US"]


def page_lines(html):
    text = re.sub(r"<script.*?</script>|<style.*?</style>", " ", html, flags=re.S | re.I)
    text = re.sub(r"<[^>]+>", "\n", text)
    lines = []
    for raw in text.splitlines():
        line = htmllib.unescape(raw).replace("\xa0", " ").replace(" ", " ").strip()
        if line:
            lines.append(line)
    return lines


def index_of(lines, predicate, start=0):
    for i in range(start, len(lines)):
        if predicate(lines[i]):
            return i
    return -1


def parse(html):
    lines = page_lines(html)
    out = {"featured_title": "", "featured": [], "search": [], "predicts": []}

    i = index_of(lines, lambda l: l.startswith("Tendances à la une"))
    j = index_of(lines, lambda l: l == "Tendances de recherche" or l.startswith("Désolé")
                 or l.startswith("Pinterest Predicts"), max(i, 0))
    if i >= 0 and j > i:
        out["featured_title"] = lines[i]
        out["featured"] = [l for l in lines[i + 1:j] if not l.startswith("Tendances présentant")][:10]

    k = index_of(lines, lambda l: l == "Variation annuelle")
    end = index_of(lines, lambda l: l.startswith("Voir la liste complète"), max(k, 0))
    if k >= 0 and end > k:
        cells = lines[k + 1:end]
        for n in range(0, len(cells) - 3, 4):
            out["search"].append({"keyword": cells[n], "weekly": cells[n + 1],
                                  "monthly": cells[n + 2], "yearly": cells[n + 3]})

    p = index_of(lines, lambda l: l.startswith("Voir la boîte à outils"))
    if p >= 0:
        for n in range(p + 2, len(lines)):
            if lines[n].startswith("; Ouvrir dans un nouvel onglet") and not lines[n - 1].startswith(";"):
                out["predicts"].append(lines[n - 1])
            if re.match(r"^\d+ – \d+ sur \d+$", lines[n]):
                break

    # Pour les pays sans données publiques (ex. Suisse), Pinterest affiche les États-Unis.
    out["fallback_us"] = "États-Unis" in out["featured_title"]
    if not out["featured"] and not out["search"] and not out["predicts"]:
        raise browser.SourceError("Pinterest Trends n'a pas renvoyé de tendances pour ce pays. "
                                  "Pinterest a peut-être changé sa page.")
    return out


def trends(country, profile_dir):
    if country not in COUNTRIES:
        raise browser.SourceError("Pinterest Trends ne couvre pas ce pays.")
    html = browser.fetch_page(f"https://trends.pinterest.com/?country={country}", profile_dir,
                              timeout=75, site="Pinterest Trends")
    data = parse(html)
    data["country"] = country
    return data
