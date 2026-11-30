"""Fabrique la démo en ligne de Moodads (site statique, pour Netlify ou autre).

Étapes :
1. Lance une instance de Moodads séparée, avec sa propre base (jamais ta vraie bibliothèque) :
       $env:MOODADS_DATA = "build\\demo-data"; py -3 app\\main.py --port 8020 --no-browser --no-autocheck
2. Puis :  py -3 tools\\build_demo.py
   Le script remplit une bibliothèque d'exemple avec de vraies pubs (Meta, TikTok, Google),
   fige toutes les réponses de l'API dans demo/api.json, copie les visuels dans demo/
   et prépare l'interface (web/ + demo.js). Le dossier demo/ est prêt à publier.

Options : --server URL (défaut http://127.0.0.1:8020), --skip-populate (re-figer sans re-remplir).
"""

import argparse
import hashlib
import json
import mimetypes
import shutil
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "demo"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36"

COUNTRY = "FR"
META_QUERIES = ["typology", "sérum visage"]
GOOGLE_DOMAIN = "typology.com"
TIKTOK_ACCOUNTS = ["typologyparis", "sephorafrance"]
PIN_ACCOUNTS = ["sephorafrance", "elle"]
FOLDERS = ["Skincare – inspirations", "Vidéos TikTok", "Google Ads"]

SERVER = "http://127.0.0.1:8020"
SNAP = {}


def call(path, method="GET", body=None, timeout=240, tries=3):
    """Appel à l'API ; les lectures sont réessayées (les sites répondent parfois trop lentement)."""
    for attempt in range(tries if method == "GET" else 1):
        try:
            return _call(path, method, body, timeout)
        except RuntimeError as e:
            if attempt + 1 >= (tries if method == "GET" else 1) or "trop de temps" not in str(e):
                raise
            log(f"   nouvel essai : {path}")
            time.sleep(5)


def _call(path, method, body, timeout):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(SERVER + "/api" + path, data=data, method=method,
                                 headers={"Content-Type": "application/json"} if data else {})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read() or b"{}")
    except urllib.error.HTTPError as e:
        msg = json.loads(e.read() or b"{}").get("error", str(e))
        raise RuntimeError(f"{method} {path} : {msg}") from None


def key_of(path):
    """Clé normalisée d'une requête : chemin + paramètres triés (sans refresh ni valeurs vides)."""
    u = urllib.parse.urlsplit(path)
    q = sorted((k, v) for k, v in urllib.parse.parse_qsl(u.query) if v and k != "refresh")
    return u.path + ("?" + urllib.parse.urlencode(q) if q else "")


def snap(path):
    try:
        data = call(path)
    except RuntimeError as e:
        data = {"__error": str(e).split(" : ", 1)[-1]}
    SNAP[key_of(path)] = data
    return data


def log(*a):
    print(*a, flush=True)


# ---------- 1. Remplissage de la bibliothèque d'exemple ----------

def populate():
    log("Réglages…")
    call("/settings", "PUT", {"default_countries": [COUNTRY], "tiktok_accounts": TIKTOK_ACCOUNTS,
                              "pinterest_accounts": PIN_ACCOUNTS, "theme": "light"})
    existing = {f["name"]: f["id"] for f in flat_folders(call("/folders"))}
    folders = {}
    for name in FOLDERS:
        folders[name] = existing.get(name) or call("/folders", "POST", {"name": name})["id"]
    log("Meta…")
    for q in META_QUERIES:
        ads = []
        for order in ("reach", "recent"):
            try:
                res = call(f"/meta/search?{urllib.parse.urlencode({'q': q, 'country': COUNTRY, 'media': 'all', 'order': order})}")
            except RuntimeError as e:
                log("  ", e)
                continue
            log(f"  {q} ({order}) : {len(res['ads'])} pubs")
            if order == "reach":
                ads = res["ads"]
                picks = [a for a in res["ads"] if a.get("preview_url")][:6]
                for a in picks:
                    if not a.get("saved_id"):
                        try:
                            call("/meta/save", "POST", {"ad_id": a["id"], "country": COUNTRY, "folder_id": folders[FOLDERS[0]]})
                        except RuntimeError as e:
                            log("   ", e)
        if q == META_QUERIES[0] and ads:
            if not any(w["query"] == q for w in call("/watches")):
                call("/watches", "POST", {"query": q, "countries": [COUNTRY], "media": "all",
                                          "baseline_ids": [a["id"] for a in ads[5:]]})
    log("TikTok…")
    for h in TIKTOK_ACCOUNTS:
        try:
            d = call(f"/tiktok/creator?handle={h}")
        except RuntimeError as e:
            log("  ", e)
            continue
        for v in d["videos"][:3]:
            try:
                call("/tiktok/save", "POST", {"id": v["id"], "handle": v["handle"], "country": COUNTRY,
                                              "folder_id": folders[FOLDERS[1]]})
            except RuntimeError as e:
                log("   ", e)
    log("Google…")
    try:
        g = call(f"/google/search?{urllib.parse.urlencode({'country': COUNTRY, 'platform': 'all', 'domain': GOOGLE_DOMAIN})}")
        for c in [c for c in g.get("creatives", []) if c.get("image_url")][:4]:
            name = c.get("advertiser_name") or g["advertiser"]["name"]
            call("/external/save", "POST", {
                "source": "google", "id": c["id"], "folder_id": folders[FOLDERS[2]], "title": f"Pub Google · {name}",
                "advertiser": name, "platform": "Google", "country": COUNTRY, "media_type": "static", "ratio": "",
                "source_url": c["url"], "image_url": c["image_url"],
                "notes": f"Pub trouvée sur Google Ads Transparency ({GOOGLE_DOMAIN})."})
    except RuntimeError as e:
        log("  ", e)


def flat_folders(tree):
    items = tree.get("folders", tree) if isinstance(tree, dict) else tree
    out = []
    for f in items or []:
        out.append(f)
        out += flat_folders(f.get("children") or [])
    return out


# ---------- 2. Instantané de toutes les réponses ----------

def snapshot():
    log("Instantané de l'API…")
    for p in ("/settings", "/tags", "/stats", "/folders", "/watches", "/watches/news",
              "/pinterest/session", "/trends", f"/trends?country={COUNTRY}"):
        snap(p)
    favs = call("/favorites")
    SNAP["__favorites"] = favs
    for f in favs:
        SNAP[f"/api-fav/{f['id']}"] = f
    for q in META_QUERIES:
        for order in ("reach", "recent"):
            d = snap(f"/meta/search?{urllib.parse.urlencode({'q': q, 'country': COUNTRY, 'media': 'all', 'order': order})}")
            d["more_available"] = False
    g = snap(f"/google/search?{urllib.parse.urlencode({'country': COUNTRY, 'platform': 'all', 'domain': GOOGLE_DOMAIN})}")
    with ThreadPoolExecutor(3) as pool:
        list(pool.map(lambda c: snap(f"/google/creative?{urllib.parse.urlencode({'advertiser': c['advertiser_id'], 'creative': c['id'], 'country': COUNTRY})}"),
                      (g.get("creatives") or [])[:12]))
    vids = []
    for h in TIKTOK_ACCOUNTS:
        d = snap(f"/tiktok/creator?handle={h}")
        vids += [v["id"] for v in (d.get("videos") or [])]
    vids += [f["external_id"].split(":", 1)[1] for f in favs if f.get("external_id", "").startswith("tiktok:")]
    with ThreadPoolExecutor(3) as pool:
        list(pool.map(lambda i: snap(f"/tiktok/video?id={i}"), list(dict.fromkeys(vids))))
    for a in PIN_ACCOUNTS:
        snap(f"/pinterest/feed?target={a}")
    snap(f"/pinterest/trends?country={COUNTRY}")
    snap(f"/youtube/popular?country={COUNTRY}")


# ---------- 3. Visuels : copiés en local (les liens des réseaux expirent) ----------

IMG_KEYS = {"preview_url", "image_url", "page_logo", "cover", "avatar", "image", "thumbnail", "thumb", "img"}
VIDEO_KEYS = {"video_url", "play"}


def localize(data, img_dir):
    urls = set()

    def walk(o):
        if isinstance(o, dict):
            for k, v in o.items():
                if isinstance(v, str) and v.startswith("https://") and (k in IMG_KEYS or k.endswith("_image")):
                    urls.add(v)
                else:
                    walk(v)
        elif isinstance(o, list):
            for v in o:
                walk(v)
    walk(data)
    log(f"Téléchargement de {len(urls)} visuels…")
    mapping = {}

    def fetch(u):
        name = hashlib.sha1(u.encode()).hexdigest()[:20]
        try:
            req = urllib.request.Request(u, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=40) as r:
                mime = (r.headers.get_content_type() or "").lower()
                body = r.read(8 * 1024 * 1024)
            if not mime.startswith("image/"):
                return
            ext = {"image/jpeg": ".jpg", "image/webp": ".webp", "image/png": ".png", "image/gif": ".gif"}.get(mime) \
                or mimetypes.guess_extension(mime) or ".jpg"
            (img_dir / (name + ext)).write_bytes(body)
            mapping[u] = f"img/{name}{ext}"
        except Exception:
            pass
    with ThreadPoolExecutor(8) as pool:
        list(pool.map(fetch, urls))
    log(f"  {len(mapping)} visuels copiés")

    def rewrite(o):
        if isinstance(o, dict):
            for k, v in list(o.items()):
                if isinstance(v, str) and v.startswith("https://"):
                    if v in mapping:
                        o[k] = mapping[v]
                    elif k in IMG_KEYS or k.endswith("_image") or k in VIDEO_KEYS:
                        o[k] = ""  # visuel ou vidéo externe : les liens expirent, on ne les garde pas
                else:
                    rewrite(v)
        elif isinstance(o, list):
            for v in o:
                rewrite(v)
    rewrite(data)


def relink(o):
    """Chemins relatifs (« img/… », « media/… ») pour que la démo marche hors de la racine d'un site."""
    if isinstance(o, dict):
        for k, v in o.items():
            if isinstance(v, str) and v.startswith(("/img/", "/media/")):
                o[k] = v[1:]
            else:
                relink(v)
    elif isinstance(o, list):
        for v in o:
            relink(v)


def write_artifact_page(html):
    """Version de la page pour claude.ai : sans <html>/<head>/<body> (ajoutés à la publication)."""
    import re
    head = re.search(r"<head>(.*?)</head>", html, re.S).group(1)
    body = re.search(r"<body>(.*?)</body>", html, re.S).group(1)
    head = "\n".join(l for l in head.splitlines() if "<meta charset" not in l and 'name="viewport"' not in l)
    dest = ROOT / "build" / "artifact"
    dest.mkdir(parents=True, exist_ok=True)
    (dest / "index.html").write_text(head.strip() + "\n" + body.strip() + "\n", encoding="utf-8")


def clean_settings(s):
    for k in list(s):
        if any(w in k.lower() for w in ("token", "key", "backup", "path", "dir")):
            s[k] = ""
    return s


def build_site(data_dir):
    if OUT.exists():
        shutil.rmtree(OUT)
    shutil.copytree(ROOT / "web", OUT)
    (OUT / "img").mkdir()
    media_src = Path(data_dir) / "media"
    favs = SNAP["__favorites"]
    used = {f["file"] for f in favs if f.get("file")}
    if used:
        (OUT / "media").mkdir()
        for name in used:
            if (media_src / name).exists():
                shutil.copy2(media_src / name, OUT / "media" / name)
    if isinstance(SNAP.get("/settings"), dict):
        clean_settings(SNAP["/settings"])
    localize(SNAP, OUT / "img")
    relink(SNAP)
    (OUT / "api.json").write_text(json.dumps(SNAP, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    html = (OUT / "index.html").read_text(encoding="utf-8")
    stamp = time.strftime("%Y%m%d%H%M")
    html = html.replace('<script src="/app.js', f'<script src="/demo.js?v={stamp}"></script>\n  <script src="/app.js')
    html = html.replace('href="/styles.css', 'href="styles.css').replace('src="/app.js', 'src="app.js').replace('src="/demo.js', 'src="demo.js')
    (OUT / "index.html").write_text(html, encoding="utf-8")
    write_artifact_page(html)
    shutil.copy2(ROOT / "tools" / "demo.js", OUT / "demo.js")
    (OUT / "netlify.toml").write_text('[build]\n  publish = "."\n\n[[headers]]\n  for = "/api.json"\n  [headers.values]\n'
                                      '    Cache-Control = "public, max-age=300"\n', encoding="utf-8")
    size = sum(p.stat().st_size for p in OUT.rglob("*") if p.is_file()) / 1e6
    log(f"Démo prête dans {OUT} ({size:.1f} Mo, {len(favs)} pubs en bibliothèque)")


def main():
    global SERVER
    ap = argparse.ArgumentParser()
    ap.add_argument("--server", default=SERVER)
    ap.add_argument("--data", default=str(ROOT / "build" / "demo-data"))
    ap.add_argument("--skip-populate", action="store_true")
    args = ap.parse_args()
    SERVER = args.server.rstrip("/")
    if not args.skip_populate:
        populate()
    snapshot()
    build_site(args.data)


if __name__ == "__main__":
    sys.exit(main())
