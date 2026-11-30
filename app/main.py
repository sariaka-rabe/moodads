"""Moodads - serveur local (phase 1).

Aucune dependance externe : uniquement la bibliotheque standard de Python.
Lance avec :  python app/main.py   (ou double-clic sur "Lancer Moodads.bat")
"""

import base64
import hashlib
import json
import mimetypes
import os
import re
import sqlite3
import sys
import subprocess
import threading
import time
import urllib.parse
import urllib.request
import uuid
import webbrowser
from collections import Counter
from datetime import datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from collectors import google_ads, links, meta, pinterest, pinterest_feed, tiktok_embed, youtube
from collectors import browser
from collectors.browser import SourceError
from collectors.browser import find_browser as browser_exe
from collectors.browser import _lock_for as browser_lock

try:
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:
    pass

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web"
# Dossier de données : data/ par défaut, ou MOODADS_DATA (sert à fabriquer la démo sans toucher à la vraie bibliothèque).
DATA = Path(os.environ["MOODADS_DATA"]).resolve() if os.environ.get("MOODADS_DATA") else ROOT / "data"
MEDIA = DATA / "media"
BROWSER_PROFILES = DATA / "browser"
IMG_CACHE = DATA / "cache" / "img"
IMG_CACHE_DAYS = 14
DB_PATH = DATA / "moodads.db"
HOST = "127.0.0.1"
PORT = int(os.environ.get("MOODADS_PORT", "8000"))
if "--port" in sys.argv:  # utile pour les tests : python app/main.py --port 8010
    PORT = int(sys.argv[sys.argv.index("--port") + 1])
MAX_BODY = 300 * 1024 * 1024  # 300 Mo (base64 inclus)

MEDIA_TYPES = {"video", "static", "carousel"}

DEFAULT_TAGS = {
    "hook": ["Question", "Problème / solution", "Avant / après", "Chiffre choc",
             "Témoignage", "Démo produit", "POV", "Unboxing"],
    "angle": ["Prix / promo", "Qualité", "Gain de temps", "Preuve sociale",
              "Urgence / rareté", "Comparaison", "Storytelling"],
    "style": ["UGC face caméra", "Minimaliste", "Typo XXL", "Photo produit",
              "Lifestyle", "Illustration / 3D", "Meme / humour", "Éditorial"],
    "secteur": ["Mode", "Beauté", "Maison", "Food", "Tech", "Sport", "Services", "B2B"],
}
CATEGORIES = list(DEFAULT_TAGS.keys())

DEFAULT_SETTINGS = {
    "theme": "light",
    "default_countries": ["FR"],
    "meta_token": "",
    "pinterest_token": "",
    "youtube_key": "",
    "perf_min_days": 30,
    "perf_min_variants": 3,
    "tiktok_accounts": [],
    "pinterest_accounts": [],
}

SCHEMA = """
CREATE TABLE IF NOT EXISTS favorites (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL DEFAULT '',
    advertiser TEXT NOT NULL DEFAULT '',
    platform TEXT NOT NULL DEFAULT '',
    country TEXT NOT NULL DEFAULT '',
    media_type TEXT NOT NULL DEFAULT 'static',
    ratio TEXT NOT NULL DEFAULT '',
    file TEXT NOT NULL DEFAULT '',
    mime TEXT NOT NULL DEFAULT '',
    source_url TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    rating INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tags (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    UNIQUE(name, category)
);
CREATE TABLE IF NOT EXISTS favorite_tags (
    favorite_id INTEGER NOT NULL REFERENCES favorites(id) ON DELETE CASCADE,
    tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    PRIMARY KEY (favorite_id, tag_id)
);
CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ads (
    id TEXT PRIMARY KEY,
    source TEXT NOT NULL,
    data TEXT NOT NULL,
    first_seen TEXT NOT NULL,
    last_seen TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS folders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    parent_id INTEGER REFERENCES folders(id),
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS collections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    client TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS collection_items (
    collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
    favorite_id INTEGER NOT NULL REFERENCES favorites(id) ON DELETE CASCADE,
    added_at TEXT NOT NULL,
    PRIMARY KEY (collection_id, favorite_id)
);
CREATE TABLE IF NOT EXISTS watches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    query TEXT NOT NULL,
    countries TEXT NOT NULL,
    media TEXT NOT NULL DEFAULT 'all',
    created_at TEXT NOT NULL,
    last_checked TEXT NOT NULL DEFAULT '',
    last_error TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS watch_ads (
    watch_id INTEGER NOT NULL REFERENCES watches(id) ON DELETE CASCADE,
    ad_id TEXT NOT NULL,
    first_seen TEXT NOT NULL,
    is_new INTEGER NOT NULL DEFAULT 0,
    seen INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (watch_id, ad_id)
);
"""


class ApiError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status
        self.message = message


def db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_db():
    MEDIA.mkdir(parents=True, exist_ok=True)
    with db() as conn:
        conn.executescript(SCHEMA)
        cols = {r["name"] for r in conn.execute("PRAGMA table_info(favorites)")}
        if "external_id" not in cols:  # ajouté en phase 2
            conn.execute("ALTER TABLE favorites ADD COLUMN external_id TEXT NOT NULL DEFAULT ''")
        if "folder_id" not in cols:  # dossiers de la bibliothèque
            conn.execute("ALTER TABLE favorites ADD COLUMN folder_id INTEGER")
        # Collections et dossiers ne font plus qu'un : chaque ancienne collection devient un dossier
        # du même nom. Une pub déjà rangée dans un dossier y reste (une pub = un seul dossier).
        for c in conn.execute("SELECT * FROM collections").fetchall():
            same = conn.execute("SELECT id FROM folders WHERE parent_id IS NULL AND lower(name) = lower(?)",
                                (c["name"],)).fetchone()
            folder_id = same["id"] if same else conn.execute(
                "INSERT INTO folders(name, parent_id, created_at) VALUES (?, NULL, ?)",
                (c["name"], c["created_at"])).lastrowid
            conn.execute("UPDATE favorites SET folder_id = ? WHERE folder_id IS NULL AND id IN "
                         "(SELECT favorite_id FROM collection_items WHERE collection_id = ?)", (folder_id, c["id"]))
            conn.execute("DELETE FROM collections WHERE id = ?", (c["id"],))
        if conn.execute("SELECT COUNT(*) FROM tags").fetchone()[0] == 0:
            for cat, names in DEFAULT_TAGS.items():
                conn.executemany("INSERT OR IGNORE INTO tags(name, category) VALUES (?, ?)",
                                 [(n, cat) for n in names])
        for key, value in DEFAULT_SETTINGS.items():
            conn.execute("INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)",
                         (key, json.dumps(value)))


# ---------- Favoris ----------

def now_iso():
    return datetime.now().isoformat(timespec="seconds")


def split_param(qs, key):
    raw = qs.get(key, [""])[0]
    return [v for v in raw.split(",") if v]


def attach_tags(conn, rows):
    items = [dict(r) for r in rows]
    if not items:
        return items
    ids = [i["id"] for i in items]
    marks = ",".join("?" * len(ids))
    tag_rows = conn.execute(
        f"SELECT ft.favorite_id, t.id, t.name, t.category FROM favorite_tags ft "
        f"JOIN tags t ON t.id = ft.tag_id WHERE ft.favorite_id IN ({marks}) ORDER BY t.category, t.name",
        ids).fetchall()
    by_fav = {}
    for r in tag_rows:
        by_fav.setdefault(r["favorite_id"], []).append(
            {"id": r["id"], "name": r["name"], "category": r["category"]})
    by_col = {}
    for r in conn.execute(f"SELECT favorite_id, collection_id FROM collection_items WHERE favorite_id IN ({marks})", ids):
        by_col.setdefault(r["favorite_id"], []).append(r["collection_id"])
    for i in items:
        i["tags"] = by_fav.get(i["id"], [])
        i["collection_ids"] = by_col.get(i["id"], [])
        i["media_url"] = f"/media/{i['file']}" if i["file"] else ""
    return items


def list_favorites(qs):
    where, params = [], []
    q = qs.get("q", [""])[0].strip()
    if q:
        where.append("(f.title LIKE ? OR f.advertiser LIKE ? OR f.notes LIKE ?)")
        params += [f"%{q}%"] * 3
    for field, key in (("media_type", "type"), ("platform", "platform"),
                       ("country", "country"), ("ratio", "ratio")):
        vals = split_param(qs, key)
        if vals:
            where.append(f"f.{field} IN ({','.join('?' * len(vals))})")
            params += vals
    for tag_id in split_param(qs, "tags"):
        if tag_id.isdigit():
            where.append("EXISTS (SELECT 1 FROM favorite_tags ft WHERE ft.favorite_id = f.id AND ft.tag_id = ?)")
            params.append(int(tag_id))
    folder = qs.get("folder", [""])[0]
    if folder == "none":
        where.append("f.folder_id IS NULL")
    elif folder.isdigit():
        where.append("f.folder_id = ?")
        params.append(int(folder))
    collection = qs.get("collection", [""])[0]
    if collection.isdigit():
        where.append("EXISTS (SELECT 1 FROM collection_items ci WHERE ci.favorite_id = f.id AND ci.collection_id = ?)")
        params.append(int(collection))
    min_rating = qs.get("min_rating", [""])[0]
    if min_rating.isdigit():
        where.append("f.rating >= ?")
        params.append(int(min_rating))
    sort = qs.get("sort", ["recent"])[0]
    order = {"rating": "f.rating DESC, f.created_at DESC",
             "oldest": "f.created_at ASC"}.get(sort, "f.created_at DESC")
    limit = qs.get("limit", [""])[0]
    sql = "SELECT * FROM favorites f"
    if where:
        sql += " WHERE " + " AND ".join(where)
    sql += " ORDER BY " + order
    if limit.isdigit():
        sql += f" LIMIT {int(limit)}"
    with db() as conn:
        return attach_tags(conn, conn.execute(sql, params).fetchall())


def get_favorite(conn, fav_id):
    row = conn.execute("SELECT * FROM favorites WHERE id = ?", (fav_id,)).fetchone()
    if not row:
        raise ApiError(404, "Pub introuvable.")
    return attach_tags(conn, [row])[0]


def clean_fields(data):
    out = {}
    for key in ("title", "advertiser", "platform", "country", "ratio", "source_url", "notes"):
        if key in data:
            out[key] = str(data[key] or "").strip()[:5000]
    if "media_type" in data:
        if data["media_type"] not in MEDIA_TYPES:
            raise ApiError(400, "Type de pub inconnu.")
        out["media_type"] = data["media_type"]
    if "rating" in data:
        try:
            out["rating"] = max(0, min(5, int(data["rating"] or 0)))
        except (TypeError, ValueError):
            raise ApiError(400, "La note doit être un nombre entre 0 et 5.")
    if out.get("source_url") and not re.match(r"^https?://", out["source_url"], re.I):
        raise ApiError(400, "Le lien doit commencer par http:// ou https://")
    return out


def save_upload(file_obj):
    mime = str(file_obj.get("mime") or "")
    if not (mime.startswith("image/") or mime.startswith("video/")):
        raise ApiError(400, "Seuls les images et les vidéos sont acceptées.")
    try:
        raw = base64.b64decode(file_obj.get("data") or "", validate=True)
    except Exception:
        raise ApiError(400, "Fichier illisible.")
    if not raw:
        raise ApiError(400, "Fichier vide.")
    ext = mimetypes.guess_extension(mime) or Path(str(file_obj.get("name") or "")).suffix or ".bin"
    if ext == ".jpe":
        ext = ".jpg"
    name = uuid.uuid4().hex + ext
    (MEDIA / name).write_bytes(raw)
    return name, mime


def set_tags(conn, fav_id, tag_ids):
    conn.execute("DELETE FROM favorite_tags WHERE favorite_id = ?", (fav_id,))
    ids = {int(t) for t in tag_ids if str(t).isdigit()}
    conn.executemany("INSERT OR IGNORE INTO favorite_tags(favorite_id, tag_id) "
                     "SELECT ?, id FROM tags WHERE id = ?", [(fav_id, t) for t in ids])


def create_favorite(data):
    fields = clean_fields(data)
    file_obj = data.get("file")
    if not file_obj and not fields.get("source_url"):
        raise ApiError(400, "Ajoute une capture, une vidéo ou au moins un lien.")
    fields.setdefault("media_type", "static")
    with db() as conn:  # dossier vérifié avant d'écrire le fichier
        fields["folder_id"] = valid_folder(conn, data.get("folder_id"))
    if file_obj:
        fields["file"], fields["mime"] = save_upload(file_obj)
    fields["created_at"] = now_iso()
    with db() as conn:
        cols = ",".join(fields)
        cur = conn.execute(f"INSERT INTO favorites({cols}) VALUES ({','.join('?' * len(fields))})",
                           list(fields.values()))
        set_tags(conn, cur.lastrowid, data.get("tag_ids") or [])
        return get_favorite(conn, cur.lastrowid)


def update_favorite(fav_id, data):
    fields = clean_fields(data)
    with db() as conn:
        get_favorite(conn, fav_id)
        if fields:
            sets = ",".join(f"{k} = ?" for k in fields)
            conn.execute(f"UPDATE favorites SET {sets} WHERE id = ?", [*fields.values(), fav_id])
        if "tag_ids" in data:
            set_tags(conn, fav_id, data.get("tag_ids") or [])
        if "folder_id" in data:
            conn.execute("UPDATE favorites SET folder_id = ? WHERE id = ?", (valid_folder(conn, data["folder_id"]), fav_id))
        if "collection_ids" in data:
            ids = {int(c) for c in data.get("collection_ids") or [] if str(c).isdigit()}
            conn.execute("DELETE FROM collection_items WHERE favorite_id = ?", (fav_id,))
            conn.executemany("INSERT OR IGNORE INTO collection_items(collection_id, favorite_id, added_at) "
                             "SELECT id, ?, ? FROM collections WHERE id = ?",
                             [(fav_id, now_iso(), c) for c in ids])
        return get_favorite(conn, fav_id)


def delete_favorite(fav_id):
    with db() as conn:
        fav = get_favorite(conn, fav_id)
        conn.execute("DELETE FROM favorites WHERE id = ?", (fav_id,))
    if fav["file"]:
        try:
            (MEDIA / fav["file"]).unlink()
        except OSError:
            pass
    return {"ok": True}


# ---------- Tags, réglages, stats ----------

def list_tags():
    with db() as conn:
        rows = conn.execute(
            "SELECT t.id, t.name, t.category, COUNT(ft.favorite_id) AS uses FROM tags t "
            "LEFT JOIN favorite_tags ft ON ft.tag_id = t.id GROUP BY t.id ORDER BY t.category, t.name").fetchall()
        return [dict(r) for r in rows]


def create_tag(data):
    name = str(data.get("name") or "").strip()[:60]
    category = data.get("category")
    if not name:
        raise ApiError(400, "Le tag doit avoir un nom.")
    if category not in CATEGORIES:
        raise ApiError(400, "Catégorie inconnue.")
    with db() as conn:
        conn.execute("INSERT OR IGNORE INTO tags(name, category) VALUES (?, ?)", (name, category))
        row = conn.execute("SELECT id, name, category FROM tags WHERE name = ? AND category = ?",
                           (name, category)).fetchone()
        return {**dict(row), "uses": 0}


def delete_tag(tag_id):
    with db() as conn:
        conn.execute("DELETE FROM tags WHERE id = ?", (tag_id,))
    return {"ok": True}


def get_settings():
    with db() as conn:
        rows = conn.execute("SELECT key, value FROM settings").fetchall()
    out = {r["key"]: json.loads(r["value"]) for r in rows}
    out["data_dir"] = str(DATA)
    return out


def put_settings(data):
    with db() as conn:
        for key, value in data.items():
            if key in DEFAULT_SETTINGS:
                conn.execute("INSERT OR REPLACE INTO settings(key, value) VALUES (?, ?)",
                             (key, json.dumps(value)))
    return get_settings()


def get_stats():
    since = (datetime.now() - timedelta(days=30)).isoformat(timespec="seconds")
    week = (datetime.now() - timedelta(days=7)).isoformat(timespec="seconds")
    with db() as conn:
        total = conn.execute("SELECT COUNT(*) FROM favorites").fetchone()[0]
        by_type = {r[0]: r[1] for r in conn.execute(
            "SELECT media_type, COUNT(*) FROM favorites GROUP BY media_type")}
        this_week = conn.execute("SELECT COUNT(*) FROM favorites WHERE created_at >= ?", (week,)).fetchone()[0]
        top_tags = [dict(r) for r in conn.execute(
            "SELECT t.id, t.name, t.category, COUNT(*) AS uses FROM favorite_tags ft "
            "JOIN tags t ON t.id = ft.tag_id JOIN favorites f ON f.id = ft.favorite_id "
            "WHERE f.created_at >= ? GROUP BY t.id ORDER BY uses DESC, t.name LIMIT 8", (since,))]
    return {"total": total, "by_type": by_type, "this_week": this_week, "top_tags": top_tags}


# ---------- Explorer : Meta Ad Library ----------

SEARCH_CACHE = {}  # (requête, pays, format) -> (horodatage, résultat)
CACHE_SECONDS = 15 * 60
CACHE_LOCK = threading.Lock()
MAX_DOWNLOAD = 250 * 1024 * 1024
USER_AGENT = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
              "(KHTML, like Gecko) Chrome/130.0 Safari/537.36")


def is_performing(ad, settings):
    return (ad["days"] >= int(settings.get("perf_min_days") or 30)
            or ad["variants"] >= int(settings.get("perf_min_variants") or 3))


def saved_external_ids():
    with db() as conn:
        return {r[0]: r[1] for r in conn.execute(
            "SELECT external_id, id FROM favorites WHERE external_id != ''")}


def decorate(ads, settings):
    saved = saved_external_ids()
    for ad in ads:
        ad["performing"] = is_performing(ad, settings)
        ad["saved_id"] = saved.get(f"meta:{ad['id']}")
    return ads


def store_ads(ads):
    """Mémorise les pubs Meta observées (sert à la veille et aux tendances)."""
    now = now_iso()
    with db() as conn:
        for a in ads:
            row = conn.execute("SELECT data FROM ads WHERE id = ?", (f"meta:{a['id']}",)).fetchone()
            if row:  # on cumule les pays où la pub a été vue
                old = json.loads(row["data"])
                a = {**a, "countries": sorted(set(old.get("countries", [])) | set(a["countries"]))}
            conn.execute(
                "INSERT INTO ads(id, source, data, first_seen, last_seen) VALUES (?, 'meta', ?, ?, ?) "
                "ON CONFLICT(id) DO UPDATE SET data = excluded.data, last_seen = excluded.last_seen",
                (f"meta:{a['id']}", json.dumps(a, ensure_ascii=False), now, now))
    return now


def meta_search(qs):
    query = qs.get("q", [""])[0].strip()
    if len(query) < 2:
        raise ApiError(400, "Tape au moins 2 caractères.")
    settings = get_settings()
    countries = [c.upper() for c in split_param(qs, "country") if re.fullmatch(r"[A-Za-z]{2}", c)]
    countries = countries or settings.get("default_countries") or ["FR"]
    if len(countries) > 5:
        raise ApiError(400, "Choisis 5 pays au maximum par recherche.")
    media = qs.get("media", ["all"])[0]
    if media not in ("all", "video", "image"):
        media = "all"
    order = qs.get("order", ["reach"])[0]
    if order not in meta.ORDER_MODE:
        order = "reach"
    key = (query.lower(), tuple(sorted(countries)), media, order)
    refresh = qs.get("refresh", [""])[0] == "1"
    with CACHE_LOCK:
        hit = SEARCH_CACHE.get(key)
    if qs.get("more", [""])[0] == "1":
        return meta_search_more(key, hit, query, countries, media, settings, order)
    if hit and not refresh and time.time() - hit[0] < CACHE_SECONDS:
        result = hit[1]
    else:
        try:
            ads, totals, errors = meta.search(query, countries, media, BROWSER_PROFILES, order)
        except meta.MetaError as e:
            raise ApiError(502, str(e))
        if errors and not ads:
            raise ApiError(502, errors[0])
        now = store_ads(ads)
        result = {"ads": ads, "totals": totals, "errors": errors, "fetched_at": now,
                  "countries": countries, "query": query, "media": media, "order": order}
        with CACHE_LOCK:
            SEARCH_CACHE[key] = (time.time(), result)
    out = dict(result)
    out["ads"] = decorate([dict(a) for a in result["ads"]], settings)
    out["more_available"] = bool(more_variants_left(result))
    return out


# La page Meta ne charge qu'une trentaine de pubs par recherche : pour en avoir plus, on relance la
# même recherche filtrée par format (vidéos, images, mèmes), qui fait remonter d'autres pubs.
MORE_VARIANTS = {"all": ["video", "image", "meme"], "image": ["meme"], "video": []}


def more_variants_left(result):
    done = result.get("variants_done", [])
    return [v for v in MORE_VARIANTS.get(result.get("media", "all"), []) if v not in done]


def meta_search_more(key, hit, query, countries, media, settings, order="reach"):
    if not hit:
        raise ApiError(409, "Relance d'abord la recherche.")
    result = hit[1]
    left = more_variants_left(result)
    if not left:
        return {"new_ads": [], "more_available": False}
    variant = left[0]
    try:
        ads, _, _errors = meta.search(query, countries, variant, BROWSER_PROFILES, order)
    except meta.MetaError as e:
        raise ApiError(502, str(e))
    result.setdefault("variants_done", []).append(variant)
    known = {a["id"]: a for a in result["ads"]}
    new = []
    for a in ads:
        if a["id"] in known:
            known[a["id"]]["countries"] = sorted(set(known[a["id"]]["countries"]) | set(a["countries"]))
        else:
            new.append(a)
    if ads:
        store_ads(ads)
    result["ads"] = result["ads"] + new
    with CACHE_LOCK:
        SEARCH_CACHE[key] = (time.time(), result)
    return {"new_ads": decorate([dict(a) for a in new], settings), "more_available": bool(more_variants_left(result))}


def download(url):
    """Télécharge un visuel ou une vidéo (fbcdn) et renvoie (nom de fichier, type)."""
    if not url or not url.startswith("https://"):
        return None
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(req, timeout=90) as resp:
            mime = (resp.headers.get_content_type() or "").lower()
            if not (mime.startswith("image/") or mime.startswith("video/")):
                return None
            data = resp.read(MAX_DOWNLOAD + 1)
    except Exception as e:
        sys.stdout.write(f"  Téléchargement impossible : {e!r}\n")
        return None
    if not data or len(data) > MAX_DOWNLOAD:
        return None
    ext = mimetypes.guess_extension(mime) or (".mp4" if mime.startswith("video/") else ".jpg")
    if ext == ".jpe":
        ext = ".jpg"
    name = uuid.uuid4().hex + ext
    (MEDIA / name).write_bytes(data)
    return name, mime


def meta_save(data):
    ad_id = str(data.get("ad_id") or "")
    if not re.fullmatch(r"\d{5,25}", ad_id):
        raise ApiError(400, "Identifiant de pub invalide.")
    external = f"meta:{ad_id}"
    with db() as conn:
        folder_id = valid_folder(conn, data.get("folder_id"))
        existing = conn.execute("SELECT id FROM favorites WHERE external_id = ?", (external,)).fetchone()
        if existing:
            return get_favorite(conn, existing["id"])
        row = conn.execute("SELECT data FROM ads WHERE id = ?", (external,)).fetchone()
    if not row:
        raise ApiError(404, "Pub introuvable : relance la recherche puis réessaie.")
    ad = json.loads(row["data"])

    saved = None
    if ad["media_type"] == "video":
        saved = download(ad.get("video_url"))
    if not saved:
        saved = download(ad.get("image_url")) or download(ad.get("preview_url"))
    file_name, mime = saved if saved else ("", "")
    # Le type d'origine est conservé, même si seule l'image d'aperçu d'une vidéo a pu être copiée.
    media_type = ad["media_type"]

    platforms = ad.get("platforms") or []
    platform = "Instagram" if "Instagram" in platforms and "Facebook" not in platforms else "Facebook"
    title = ad.get("title") or (ad.get("body") or "")[:90]
    notes_parts = []
    if ad.get("body"):
        notes_parts.append("Texte de la pub :\n" + ad["body"][:2000])
    notes_parts.append(f"Diffusée depuis {ad['days']} jours, {ad['variants']} variante(s). "
                       f"Plateformes : {', '.join(platforms) or 'non précisées'}.")
    if ad.get("link_url"):
        notes_parts.append(f"Page de destination : {ad['link_url']}")
    country = str(data.get("country") or (ad.get("countries") or [""])[0])[:2].upper()
    ratio = str(data.get("ratio") or "")
    if ratio not in ("9:16", "4:5", "2:3", "1:1", "16:9", "Autre"):
        ratio = ""
    fields = {
        "title": title.strip(), "advertiser": ad.get("page_name") or "", "platform": platform,
        "country": country, "media_type": media_type, "ratio": ratio, "file": file_name, "mime": mime,
        "source_url": ad["library_url"], "notes": "\n\n".join(notes_parts), "rating": 0,
        "created_at": now_iso(), "external_id": external, "folder_id": folder_id,
    }
    with db() as conn:
        cur = conn.execute(f"INSERT INTO favorites({','.join(fields)}) VALUES ({','.join('?' * len(fields))})",
                           list(fields.values()))
        fav = get_favorite(conn, cur.lastrowid)
    fav["media_copied"] = bool(file_name)
    return fav


# ---------- Explorer : Pinterest, Google, YouTube ----------

def cached(key, seconds, compute, refresh=False):
    with CACHE_LOCK:
        hit = SEARCH_CACHE.get(key)
    if hit and not refresh and time.time() - hit[0] < seconds:
        return hit[1]
    try:
        value = compute()
    except SourceError as e:
        raise ApiError(502, str(e))
    with CACHE_LOCK:
        SEARCH_CACHE[key] = (time.time(), value)
    return value


def country_param(qs, default="FR"):
    c = qs.get("country", [default])[0].upper()
    if not re.fullmatch(r"[A-Z]{2}", c):
        raise ApiError(400, "Pays invalide.")
    return c


def pinterest_trends(qs):
    country = country_param(qs)
    refresh = qs.get("refresh", [""])[0] == "1"
    data = cached(("pinterest", country), 6 * 3600,
                  lambda: pinterest.trends(country, BROWSER_PROFILES / "pinterest"), refresh)
    return {**data, "countries": pinterest.COUNTRIES}


def google_search(qs):
    country = country_param(qs)
    platform = qs.get("platform", ["all"])[0]
    platform = platform if platform in google_ads.PLATFORMS else "all"
    refresh = qs.get("refresh", [""])[0] == "1"
    adv = qs.get("advertiser", [""])[0]
    if adv:
        data = cached(("google-adv", adv, country, platform), CACHE_SECONDS,
                      lambda: google_ads.advertiser(adv, country, platform, BROWSER_PROFILES / "google"), refresh)
    else:
        domain = qs.get("domain", [""])[0]
        data = cached(("google", domain.lower(), country, platform), CACHE_SECONDS,
                      lambda: google_ads.search(domain, country, platform, BROWSER_PROFILES / "google"), refresh)
    saved = saved_external_ids()
    out = dict(data)
    out["creatives"] = [{**c, "saved_id": saved.get(f"google:{c['id']}")} for c in data["creatives"]]
    return out


def google_creative(qs):
    country = country_param(qs)
    adv, cr = qs.get("advertiser", [""])[0], qs.get("creative", [""])[0]
    d = dict(cached(("google-cr", adv, cr, country), 6 * 3600,
                    lambda: google_ads.creative_details(adv, cr, country, BROWSER_PROFILES / "google-detail")))
    days = 0
    if d.get("first_date") and d.get("last_date"):
        days = (datetime.fromisoformat(d["last_date"]) - datetime.fromisoformat(d["first_date"])).days + 1
    active = bool(d.get("last_date")) and (datetime.now() - datetime.fromisoformat(d["last_date"])).days <= 3
    m = re.search(r"sur (\d+) variante", d.get("variants") or "")
    variants = int(m.group(1)) if m else 1
    settings = get_settings()
    d.update(days=days, active=active, variants_count=variants,
             performing=days >= int(settings.get("perf_min_days") or 30)
             or variants >= int(settings.get("perf_min_variants") or 3))
    return d


def youtube_popular(qs):
    country = country_param(qs)
    category = qs.get("category", [""])[0]
    if category and not category.isdigit():
        category = ""
    key = get_settings().get("youtube_key") or ""
    refresh = qs.get("refresh", [""])[0] == "1"
    videos = cached(("youtube", country, category, key[-6:]), 3600,
                    lambda: youtube.popular(key, country, category), refresh)
    saved = saved_external_ids()
    return {"videos": [{**v, "saved_id": saved.get(f"youtube:{v['id']}")} for v in videos],
            "categories": youtube.CATEGORIES, "has_key": bool(key)}


# Hôtes dont on accepte de télécharger un visuel lors d'un enregistrement.
SAVE_HOSTS = {"google": ("https://tpc.googlesyndication.com/",),
              "youtube": ("https://i.ytimg.com/", "https://i9.ytimg.com/")}


def external_save(data):
    source = data.get("source")
    item_id = str(data.get("id") or "")
    if source not in SAVE_HOSTS or not re.fullmatch(r"[A-Za-z0-9_-]{4,40}", item_id):
        raise ApiError(400, "Élément invalide.")
    external = f"{source}:{item_id}"
    with db() as conn:
        folder_id = valid_folder(conn, data.get("folder_id"))
        existing = conn.execute("SELECT id FROM favorites WHERE external_id = ?", (external,)).fetchone()
        if existing:
            return get_favorite(conn, existing["id"])
    fields = clean_fields({k: data.get(k, "") for k in
                           ("title", "advertiser", "platform", "country", "ratio", "source_url", "notes")})
    fields["media_type"] = "video" if source == "youtube" or data.get("media_type") == "video" else "static"
    image = str(data.get("image_url") or "")
    saved = download(image) if image.startswith(SAVE_HOSTS[source]) else None
    fields["file"], fields["mime"] = saved if saved else ("", "")
    fields.update({"rating": 0, "created_at": now_iso(), "external_id": external, "folder_id": folder_id})
    with db() as conn:
        cur = conn.execute(f"INSERT INTO favorites({','.join(fields)}) VALUES ({','.join('?' * len(fields))})",
                           list(fields.values()))
        fav = get_favorite(conn, cur.lastrowid)
    fav["media_copied"] = bool(saved)
    return fav


# ---------- Ajout automatique par liens ----------

def ratio_from(w, h):
    if not w or not h:
        return ""
    r = w / h
    best = min((("9:16", 9 / 16), ("2:3", 2 / 3), ("4:5", 4 / 5), ("1:1", 1.0), ("16:9", 16 / 9)),
               key=lambda o: abs(r - o[1]) / o[1])
    return best[0] if abs(r - best[1]) / best[1] < 0.05 else "Autre"


# ---------- Pinterest : épingles récentes (flux RSS officiels) et mots-clés associés ----------

def pinterest_feed_api(qs):
    try:
        target = pinterest_feed.clean_target(qs.get("target", [""])[0])
    except SourceError as e:
        raise ApiError(400, str(e))
    data = cached(("pinfeed", target), 3600, lambda: pinterest_feed.feed(target), qs.get("refresh", [""])[0] == "1")
    saved = saved_external_ids()
    return {**data, "pins": [{**p, "saved_id": saved.get(f"pinterest:{p['id']}")} for p in data["pins"]]}


def pinterest_related_api(qs):
    q = qs.get("q", [""])[0].strip()[:80]
    if len(q) < 2:
        raise ApiError(400, "Tape au moins 2 caractères.")
    words = cached(("pinrel", q.lower()), 6 * 3600,
                   lambda: pinterest_feed.related(q, BROWSER_PROFILES / "pinterest-search"))
    return {"query": q, "related": words}


# --- Mode connecté : l'utilisateur se connecte lui-même dans une fenêtre Edge dédiée à Moodads.
# Moodads ne voit jamais le mot de passe ; il réutilise seulement la session de ce profil.
PIN_SESSION_PROFILE = BROWSER_PROFILES / "pinterest-session"
PIN_LOGIN = {"proc": None, "last_search": 0.0, "status": None, "status_at": 0.0}
PIN_SEARCH_GAP = 20  # secondes minimum entre deux recherches, pour ménager le compte


def pin_login_open():
    proc = PIN_LOGIN["proc"]
    return proc is not None and proc.poll() is None


def pinterest_login(_data):
    if pin_login_open():
        raise ApiError(409, "La fenêtre de connexion Pinterest est déjà ouverte.")
    try:
        exe = browser_exe()
    except SourceError as e:
        raise ApiError(400, str(e))
    PIN_SESSION_PROFILE.mkdir(parents=True, exist_ok=True)
    with browser_lock(PIN_SESSION_PROFILE):
        PIN_LOGIN["proc"] = subprocess.Popen([exe, f"--user-data-dir={PIN_SESSION_PROFILE}", "--no-first-run",
                                              "--no-default-browser-check", "--new-window",
                                              "https://www.pinterest.com/login/"])
    PIN_LOGIN["status"] = None
    return {"state": "login_open"}


def pinterest_login_done(_data):
    """L'utilisateur indique avoir fini : on ferme la fenêtre Edge dédiée si elle tourne encore."""
    proc = PIN_LOGIN["proc"]
    if proc is not None and proc.poll() is None:
        proc.terminate()
        try:
            proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            proc.kill()
    PIN_LOGIN.update(proc=None, status=None)
    time.sleep(1.5)  # laisse Edge libérer le profil
    return pinterest_session({"refresh": ["1"]})


def pinterest_session(qs):
    if pin_login_open():
        return {"state": "login_open"}
    if not PIN_SESSION_PROFILE.exists():
        return {"state": "none"}
    refresh = qs.get("refresh", [""])[0] == "1"
    if not refresh and PIN_LOGIN["status"] and time.time() - PIN_LOGIN["status_at"] < 600:
        return {"state": PIN_LOGIN["status"]}
    try:
        html = browser.fetch_page("https://www.pinterest.com/", PIN_SESSION_PROFILE, timeout=60, budget_ms=6000, site="Pinterest")
    except SourceError as e:
        raise ApiError(502, str(e))
    state = "connected" if pinterest_feed.is_logged_in(html) else "disconnected"
    PIN_LOGIN.update(status=state, status_at=time.time())
    return {"state": state}


def pinterest_logout(_data):
    if pin_login_open():
        raise ApiError(409, "Ferme d'abord la fenêtre de connexion Pinterest.")
    import shutil
    target = str(PIN_SESSION_PROFILE.resolve())
    if os.name == "nt":  # les profils Edge dépassent souvent la limite de 260 caractères de Windows
        target = "\\\\?\\" + target
    with browser_lock(PIN_SESSION_PROFILE):
        shutil.rmtree(target, ignore_errors=True)
    if PIN_SESSION_PROFILE.exists():
        raise ApiError(500, "La session Pinterest n'a pas pu être entièrement effacée. Ferme Moodads, puis réessaie.")
    PIN_LOGIN.update(status=None, status_at=0.0)
    with CACHE_LOCK:
        for k in [k for k in SEARCH_CACHE if k[0] == "pinsearch"]:
            del SEARCH_CACHE[k]
    return {"state": "none"}


def pinterest_search(qs):
    q = qs.get("q", [""])[0].strip()[:80]
    if len(q) < 2:
        raise ApiError(400, "Tape au moins 2 caractères.")
    if pin_login_open():
        raise ApiError(409, "Ferme d'abord la fenêtre de connexion Pinterest (après t'être connecté).")
    if not PIN_SESSION_PROFILE.exists():
        raise ApiError(400, "Connecte-toi d'abord à Pinterest.")

    def compute():
        wait = PIN_SEARCH_GAP - (time.time() - PIN_LOGIN["last_search"])
        if wait > 0:
            raise ApiError(429, f"Patiente encore {int(wait) + 1} secondes avant une nouvelle recherche Pinterest.")
        PIN_LOGIN["last_search"] = time.time()
        html = browser.fetch_page(f"https://www.pinterest.com/search/pins/?q={urllib.parse.quote(q)}",
                                  PIN_SESSION_PROFILE, timeout=75, budget_ms=10000, site="Pinterest")
        if not pinterest_feed.is_logged_in(html):
            PIN_LOGIN.update(status="disconnected", status_at=time.time())
            raise SourceError("Tu n'es plus connecté à Pinterest : reconnecte-toi.")
        pins = pinterest_feed.parse_search(html, q)
        if not pins:
            raise SourceError("Pinterest n'a renvoyé aucune épingle pour cette recherche.")
        return {"target": f"recherche « {q} »", "title": q, "pins": pins}

    data = cached(("pinsearch", q.lower()), 6 * 3600, compute)
    saved = saved_external_ids()
    return {**data, "pins": [{**p, "saved_id": saved.get(f"pinterest:{p['id']}")} for p in data["pins"]]}


def pinterest_save(data):
    pin_id = str(data.get("id") or "")
    if not re.fullmatch(r"\d{5,25}", pin_id):
        raise ApiError(400, "Épingle invalide.")
    external = f"pinterest:{pin_id}"
    with db() as conn:
        row = conn.execute("SELECT id FROM favorites WHERE external_id = ?", (external,)).fetchone()
        if row:
            return {**get_favorite(conn, row["id"]), "media_copied": True}
        folder_id = valid_folder(conn, data.get("folder_id"))
    with CACHE_LOCK:
        feeds = [v[1] for k, v in SEARCH_CACHE.items() if k[0] in ("pinfeed", "pinsearch")]
    pin = next((p for f in feeds for p in f["pins"] if p["id"] == pin_id), None)
    if not pin:
        raise ApiError(404, "Épingle introuvable : recharge le compte puis réessaie.")
    saved = download(pinterest_feed.big_image(pin["image"], "originals")) or download(pin["image"])
    text = f"{pin['title']} {pin['desc']}"
    tag_names = links.auto_tags(text)
    ratio = str(data.get("ratio") or "")
    if ratio not in ("9:16", "4:5", "2:3", "1:1", "16:9", "Autre"):
        ratio = ""
    country = str(data.get("country") or (get_settings().get("default_countries") or ["FR"])[0])[:2].upper()
    notes = [f"Épingle du compte Pinterest « {pin['source']} »."]
    if pin["desc"] and pin["desc"] != pin["title"]:
        notes.append("Description : " + pin["desc"])
    fields = {
        "title": (pin["title"] or pin["desc"] or "Épingle Pinterest")[:300], "advertiser": pin["source"].split("/")[0],
        "platform": "Pinterest", "country": country, "media_type": "static", "ratio": ratio,
        "file": saved[0] if saved else "", "mime": saved[1] if saved else "",
        "source_url": pin["url"], "notes": "\n".join(notes), "rating": 0,
        "created_at": now_iso(), "external_id": external, "folder_id": folder_id,
    }
    with db() as conn:
        tag_ids = [r["id"] for r in conn.execute(
            f"SELECT id FROM tags WHERE name IN ({','.join('?' * len(tag_names))})", tag_names)] if tag_names else []
        cur = conn.execute(f"INSERT INTO favorites({','.join(fields)}) VALUES ({','.join('?' * len(fields))})",
                           list(fields.values()))
        set_tags(conn, cur.lastrowid, tag_ids)
        fav = get_favorite(conn, cur.lastrowid)
    fav["media_copied"] = bool(saved)
    return fav


# ---------- TikTok : vidéos récentes des comptes suivis (lecteur officiel de profil) ----------

def tiktok_profile_dir(handle):
    return BROWSER_PROFILES / f"tiktok-{sum(map(ord, handle)) % 2}"


def tiktok_creator_data(handle, refresh=False):
    handle = tiktok_embed.clean_handle(handle)
    return cached(("tiktok", handle), 3600, lambda: tiktok_embed.creator(handle, tiktok_profile_dir(handle)), refresh)


def tiktok_creator(qs):
    try:
        data = tiktok_creator_data(qs.get("handle", [""])[0], qs.get("refresh", [""])[0] == "1")
    except SourceError as e:
        raise ApiError(400, str(e))
    saved = saved_external_ids()
    return {**data, "videos": [{**v, "saved_id": saved.get(f"tiktok:{v['id']}")} for v in data["videos"]]}


def tiktok_video(qs):
    video_id = qs.get("id", [""])[0]
    # 3 profils en rotation : plusieurs fiches peuvent charger leurs statistiques en même temps.
    profile = BROWSER_PROFILES / f"tiktok-stats-{sum(map(ord, video_id)) % 3}"
    stats = dict(cached(("tiktok-stats", video_id), 3600, lambda: tiktok_embed.video_stats(video_id, profile)))
    video, _user = find_tiktok_video(video_id)
    views = video["views"] if video else 0
    stats["views"] = views
    stats["engagement"] = round((stats["likes"] + stats["comments"] + stats["shares"]) / views * 100, 2) if views else None
    return stats


def find_tiktok_video(video_id, handle=None):
    with CACHE_LOCK:
        entries = [v[1] for k, v in SEARCH_CACHE.items() if k[0] == "tiktok"]
    for data in entries:
        for v in data["videos"]:
            if v["id"] == video_id:
                return v, data["user"]
    if handle:
        try:
            data = tiktok_creator_data(handle)
        except (SourceError, ApiError):
            return None, None
        for v in data["videos"]:
            if v["id"] == video_id:
                return v, data["user"]
    return None, None


def tiktok_save(data):
    video_id = str(data.get("id") or "")
    if not re.fullmatch(r"\d{10,25}", video_id):
        raise ApiError(400, "Vidéo invalide.")
    with db() as conn:
        row = conn.execute("SELECT id FROM favorites WHERE external_id = ?", (f"tiktok:{video_id}",)).fetchone()
        if row:
            return {**get_favorite(conn, row["id"]), "media_copied": True}
        folder_id = valid_folder(conn, data.get("folder_id"))
    video, user = find_tiktok_video(video_id, data.get("handle"))
    if not video:
        raise ApiError(404, "Vidéo introuvable : recharge le compte puis réessaie.")
    country = str(data.get("country") or (get_settings().get("default_countries") or ["FR"])[0])[:2].upper()
    fav = create_tiktok_favorite(video, user, folder_id, country)
    return fav


def create_tiktok_favorite(video, user, folder_id, country):
    saved = download(video.get("play")) or download(video.get("cover"))
    desc = video.get("desc") or ""
    tag_names = links.auto_tags(desc)
    title = re.sub(r"\s*#[\wÀ-ɏ]+", "", desc).strip() or f"Vidéo de @{video['handle']}"
    notes = [f"{video['views']:,} vues · compte @{video['handle']} ({user.get('followers', 0):,} abonnés).".replace(",", " ")]
    if links.hashtags(desc):
        notes.append("Hashtags : " + " ".join(links.hashtags(desc)))
    if desc:
        notes.append("Texte : " + desc)
    fields = {
        "title": title[:300], "advertiser": f"{user.get('nickname') or video['handle']} (@{video['handle']})"[:200],
        "platform": "TikTok", "country": country, "media_type": "video",
        "ratio": ratio_from(video.get("width"), video.get("height")) or "9:16",
        "file": saved[0] if saved else "", "mime": saved[1] if saved else "",
        "source_url": video["url"], "notes": "\n".join(notes), "rating": 0,
        "created_at": now_iso(), "external_id": f"tiktok:{video['id']}", "folder_id": folder_id,
    }
    with db() as conn:
        tag_ids = [r["id"] for r in conn.execute(
            f"SELECT id FROM tags WHERE name IN ({','.join('?' * len(tag_names))})", tag_names)] if tag_names else []
        cur = conn.execute(f"INSERT INTO favorites({','.join(fields)}) VALUES ({','.join('?' * len(fields))})",
                           list(fields.values()))
        set_tags(conn, cur.lastrowid, tag_ids)
        fav = get_favorite(conn, cur.lastrowid)
    fav["media_copied"] = bool(saved and saved[1].startswith("video/"))
    return fav


def add_from_link(url, folder_id, country):
    """Crée une pub à partir d'un lien, tout rempli automatiquement. Renvoie (pub, déjà présente)."""
    try:
        info = links.describe(url)
    except SourceError as e:
        raise ApiError(502, str(e))
    # TikTok ne renvoie parfois ni titre ni miniature : on complète avec le profil officiel du compte
    # (la vidéo y figure si elle fait partie de ses 12 plus récentes) et on récupère alors la vraie vidéo.
    if info["platform"] == "TikTok" and info["embed_id"] and not info["thumbnail"]:
        handle = links.handle_from_url(info["url"]).lstrip("@")
        video, user = find_tiktok_video(info["embed_id"], handle) if handle else (None, None)
        if video:
            with db() as conn:
                row = conn.execute("SELECT id FROM favorites WHERE external_id = ?", (info["external_id"],)).fetchone()
                if row:
                    return get_favorite(conn, row["id"]), True
            return create_tiktok_favorite(video, user, folder_id, country), False
    with db() as conn:
        if info["external_id"]:
            row = conn.execute("SELECT id FROM favorites WHERE external_id = ?", (info["external_id"],)).fetchone()
        else:
            row = conn.execute("SELECT id FROM favorites WHERE source_url = ?", (info["url"],)).fetchone()
        if row:
            return get_favorite(conn, row["id"]), True
        tag_names = links.auto_tags(f"{info['title']} {info['author']}")
        tag_ids = [r["id"] for r in conn.execute(
            f"SELECT id FROM tags WHERE name IN ({','.join('?' * len(tag_names))})", tag_names)] if tag_names else []

    saved = download(info["thumbnail"]) if info["thumbnail"] else None
    if info["platform"] == "TikTok" or info.get("short"):
        ratio = "9:16"
    elif info["platform"] == "YouTube":
        ratio = "16:9"  # la miniature YouTube est en 4:3 avec bandes noires : on ne s'y fie pas
    else:
        ratio = ratio_from(info["thumb_w"], info["thumb_h"])
    tags_txt = " ".join(links.hashtags(info["title"]))
    notes = [f"Ajoutée automatiquement depuis un lien {info['platform']}."]
    if tags_txt:
        notes.append(f"Hashtags : {tags_txt}")
    if info["platform"] == "TikTok":
        notes.append("Pour garder la vidéo complète : télécharge-la depuis TikTok, puis ajoute le fichier dans cette fiche.")
    title = re.sub(r"\s*#[\wÀ-ɏ]+", "", info["title"]).strip() or info["title"] or f"Pub {info['platform']}"
    fields = {
        "title": title[:300], "advertiser": info["author"][:200], "platform": info["platform"],
        "country": country, "media_type": info["media_type"], "ratio": ratio,
        "file": saved[0] if saved else "", "mime": saved[1] if saved else "",
        "source_url": info["url"], "notes": "\n".join(notes), "rating": 0,
        "created_at": now_iso(), "external_id": info["external_id"], "folder_id": folder_id,
    }
    with db() as conn:
        cur = conn.execute(f"INSERT INTO favorites({','.join(fields)}) VALUES ({','.join('?' * len(fields))})",
                           list(fields.values()))
        set_tags(conn, cur.lastrowid, tag_ids)
        return get_favorite(conn, cur.lastrowid), False


def quick_add(data):
    urls = links.find_urls(str(data.get("text") or ""))[:30]
    if not urls:
        raise ApiError(400, "Colle au moins un lien (https://…).")
    with db() as conn:
        folder_id = valid_folder(conn, data.get("folder_id"))
    country = str(data.get("country") or (get_settings().get("default_countries") or ["FR"])[0])[:2].upper()
    results = []
    for url in urls:
        try:
            fav, existed = add_from_link(url, folder_id, country)
            results.append({"url": url, "ok": True, "existed": existed, "favorite": fav})
        except ApiError as e:
            results.append({"url": url, "ok": False, "error": e.message})
    return {"results": results}


def attach_file(fav_id, data):
    """Ajoute ou remplace le fichier d'une pub (ex. la vidéo TikTok téléchargée)."""
    file_obj = data.get("file")
    if not file_obj:
        raise ApiError(400, "Aucun fichier reçu.")
    with db() as conn:
        old = get_favorite(conn, fav_id)
    name, mime = save_upload(file_obj)
    fields = {"file": name, "mime": mime}
    if mime.startswith("video/") and old["media_type"] == "static":
        fields["media_type"] = "video"
    with db() as conn:
        conn.execute(f"UPDATE favorites SET {', '.join(f'{k} = ?' for k in fields)} WHERE id = ?", [*fields.values(), fav_id])
        fav = get_favorite(conn, fav_id)
    if old["file"]:
        try:
            (MEDIA / old["file"]).unlink()
        except OSError:
            pass
    return fav


# ---------- Dossiers (une pub est rangée dans un seul dossier, les dossiers s'imbriquent) ----------

def valid_folder(conn, folder_id):
    if folder_id in (None, "", "none", 0):
        return None
    if not str(folder_id).isdigit() or not conn.execute("SELECT 1 FROM folders WHERE id = ?", (int(folder_id),)).fetchone():
        raise ApiError(400, "Dossier introuvable.")
    return int(folder_id)


def list_folders():
    with db() as conn:
        rows = [dict(r) for r in conn.execute(
            "SELECT f.*, (SELECT COUNT(*) FROM favorites WHERE folder_id = f.id) AS count FROM folders f "
            "ORDER BY f.name COLLATE NOCASE")]
        unfiled = conn.execute("SELECT COUNT(*) FROM favorites WHERE folder_id IS NULL").fetchone()[0]
        total = conn.execute("SELECT COUNT(*) FROM favorites").fetchone()[0]
    children = {}
    for r in rows:
        children.setdefault(r["parent_id"], []).append(r)

    def deep(fid):  # nombre de pubs dans le dossier et ses sous-dossiers
        return next(r for r in rows if r["id"] == fid)["count"] + sum(deep(c["id"]) for c in children.get(fid, []))
    for r in rows:
        r["total"] = deep(r["id"])
    return {"folders": rows, "unfiled": unfiled, "total": total}


def descendants(conn, folder_id):
    out, todo = set(), [folder_id]
    while todo:
        fid = todo.pop()
        for (cid,) in conn.execute("SELECT id FROM folders WHERE parent_id = ?", (fid,)):
            if cid not in out:
                out.add(cid)
                todo.append(cid)
    return out


def save_folder(data, folder_id=None):
    with db() as conn:
        if folder_id is not None and not conn.execute("SELECT 1 FROM folders WHERE id = ?", (folder_id,)).fetchone():
            raise ApiError(404, "Dossier introuvable.")
        name = str(data.get("name") or "").strip()[:80] if "name" in data or folder_id is None else None
        if name is not None and not name:
            raise ApiError(400, "Donne un nom au dossier.")
        if "parent_id" in data or folder_id is None:
            parent = valid_folder(conn, data.get("parent_id"))
            if folder_id is not None and parent is not None and (parent == folder_id or parent in descendants(conn, folder_id)):
                raise ApiError(400, "Un dossier ne peut pas être rangé dans lui-même.")
        if folder_id is None:
            cur = conn.execute("INSERT INTO folders(name, parent_id, created_at) VALUES (?, ?, ?)", (name, parent, now_iso()))
            folder_id = cur.lastrowid
        else:
            if name is not None:
                conn.execute("UPDATE folders SET name = ? WHERE id = ?", (name, folder_id))
            if "parent_id" in data:
                conn.execute("UPDATE folders SET parent_id = ? WHERE id = ?", (parent, folder_id))
    return next(f for f in list_folders()["folders"] if f["id"] == folder_id)


def delete_folder(folder_id):
    """Supprime le dossier ; son contenu (pubs et sous-dossiers) remonte dans le dossier parent."""
    with db() as conn:
        row = conn.execute("SELECT parent_id FROM folders WHERE id = ?", (folder_id,)).fetchone()
        if not row:
            raise ApiError(404, "Dossier introuvable.")
        conn.execute("UPDATE favorites SET folder_id = ? WHERE folder_id = ?", (row["parent_id"], folder_id))
        conn.execute("UPDATE folders SET parent_id = ? WHERE parent_id = ?", (row["parent_id"], folder_id))
        conn.execute("DELETE FROM folders WHERE id = ?", (folder_id,))
    return {"ok": True}


def move_favorites(data):
    ids = [int(i) for i in data.get("ids") or [] if str(i).isdigit()][:500]
    if not ids:
        raise ApiError(400, "Aucune pub sélectionnée.")
    with db() as conn:
        target = valid_folder(conn, data.get("folder_id"))
        conn.execute(f"UPDATE favorites SET folder_id = ? WHERE id IN ({','.join('?' * len(ids))})", [target, *ids])
    return {"ok": True, "moved": len(ids)}


# ---------- Veille (recherches Meta suivies) ----------

CHECKING = set()          # identifiants de veilles en cours de vérification
CHECK_EVERY_HOURS = 12    # vérification automatique au lancement si plus ancienne


def watch_row(conn, row):
    w = dict(row)
    w["countries"] = json.loads(w["countries"])
    w["new_count"] = conn.execute("SELECT COUNT(*) FROM watch_ads WHERE watch_id = ? AND is_new = 1 AND seen = 0",
                                  (w["id"],)).fetchone()[0]
    w["total"] = conn.execute("SELECT COUNT(*) FROM watch_ads WHERE watch_id = ?", (w["id"],)).fetchone()[0]
    w["checking"] = w["id"] in CHECKING
    return w


def list_watches():
    with db() as conn:
        return [watch_row(conn, r) for r in conn.execute("SELECT * FROM watches ORDER BY created_at DESC")]


def create_watch(data):
    query = str(data.get("query") or "").strip()[:100]
    countries = [c.upper() for c in data.get("countries") or [] if re.fullmatch(r"[A-Za-z]{2}", str(c))][:5]
    media = data.get("media") if data.get("media") in ("all", "video", "image") else "all"
    if len(query) < 2 or not countries:
        raise ApiError(400, "Indique un mot-clé et au moins un pays.")
    with db() as conn:
        dup = conn.execute("SELECT id FROM watches WHERE lower(query) = lower(?) AND countries = ? AND media = ?",
                           (query, json.dumps(sorted(countries)), media)).fetchone()
        if dup:
            raise ApiError(409, "Cette recherche est déjà suivie.")
        cur = conn.execute("INSERT INTO watches(query, countries, media, created_at) VALUES (?, ?, ?, ?)",
                           (query, json.dumps(sorted(countries)), media, now_iso()))
        watch_id = cur.lastrowid
    # Les pubs déjà affichées servent de point de départ : elles ne comptent pas comme nouveautés.
    for ad in data.get("baseline_ids") or []:
        if re.fullmatch(r"\d{5,25}", str(ad)):
            with db() as conn:
                conn.execute("INSERT OR IGNORE INTO watch_ads(watch_id, ad_id, first_seen, is_new) VALUES (?, ?, ?, 0)",
                             (watch_id, str(ad), now_iso()))
    with db() as conn:
        if data.get("baseline_ids"):
            conn.execute("UPDATE watches SET last_checked = ? WHERE id = ?", (now_iso(), watch_id))
        return watch_row(conn, conn.execute("SELECT * FROM watches WHERE id = ?", (watch_id,)).fetchone())


def delete_watch(watch_id):
    with db() as conn:
        conn.execute("DELETE FROM watches WHERE id = ?", (watch_id,))
    return {"ok": True}


def check_watch(watch_id):
    with db() as conn:
        row = conn.execute("SELECT * FROM watches WHERE id = ?", (watch_id,)).fetchone()
        if not row:
            raise ApiError(404, "Veille introuvable.")
        first_check = conn.execute("SELECT COUNT(*) FROM watch_ads WHERE watch_id = ?", (watch_id,)).fetchone()[0] == 0
    if watch_id in CHECKING:
        raise ApiError(409, "Cette veille est déjà en cours de vérification.")
    CHECKING.add(watch_id)
    try:
        try:
            ads, _, errors = meta.search(row["query"], json.loads(row["countries"]), row["media"], BROWSER_PROFILES)
        except SourceError as e:
            ads, errors = [], [str(e)]
        if errors and not ads:
            with db() as conn:
                conn.execute("UPDATE watches SET last_error = ? WHERE id = ?", (errors[0], watch_id))
            raise ApiError(502, errors[0])
        now = store_ads(ads)
        # Meta ne renvoie pas toujours les mêmes pubs d'une recherche à l'autre : une pub n'est
        # « nouvelle » que si elle a démarré depuis la vérification précédente (marge d'un jour,
        # Meta ne donnant que la date).
        previous = row["last_checked"] or row["created_at"]
        since_ts = datetime.fromisoformat(previous).timestamp() - 86400
        with db() as conn:
            for ad in ads:
                is_new = 0 if first_check else int((ad.get("start_date") or 0) >= since_ts)
                conn.execute("INSERT OR IGNORE INTO watch_ads(watch_id, ad_id, first_seen, is_new) VALUES (?, ?, ?, ?)",
                             (watch_id, ad["id"], now, is_new))
            conn.execute("UPDATE watches SET last_checked = ?, last_error = '' WHERE id = ?", (now, watch_id))
            return watch_row(conn, conn.execute("SELECT * FROM watches WHERE id = ?", (watch_id,)).fetchone())
    finally:
        CHECKING.discard(watch_id)


def watch_news():
    settings = get_settings()
    out = []
    with db() as conn:
        for w in conn.execute("SELECT * FROM watches ORDER BY created_at DESC").fetchall():
            rows = conn.execute(
                "SELECT a.data FROM watch_ads wa JOIN ads a ON a.id = 'meta:' || wa.ad_id "
                "WHERE wa.watch_id = ? AND wa.is_new = 1 AND wa.seen = 0 ORDER BY wa.first_seen DESC LIMIT 60",
                (w["id"],)).fetchall()
            ads = decorate([json.loads(r["data"]) for r in rows], settings)
            if ads:
                out.append({"id": w["id"], "query": w["query"], "countries": json.loads(w["countries"]), "ads": ads})
    return {"watches": out}


def mark_news_seen(data):
    with db() as conn:
        if str(data.get("watch_id") or "").isdigit():
            conn.execute("UPDATE watch_ads SET seen = 1 WHERE watch_id = ?", (int(data["watch_id"]),))
        else:
            conn.execute("UPDATE watch_ads SET seen = 1")
    return {"ok": True}


def auto_check_watches():
    """Au lancement : revérifie en arrière-plan les veilles anciennes, une par une."""
    limit = (datetime.now() - timedelta(hours=CHECK_EVERY_HOURS)).isoformat(timespec="seconds")
    with db() as conn:
        ids = [r[0] for r in conn.execute("SELECT id FROM watches WHERE last_checked < ? OR last_checked = ''", (limit,))]
    for watch_id in ids:
        try:
            check_watch(watch_id)
            sys.stdout.write(f"  Veille {watch_id} vérifiée.\n")
        except Exception as e:
            sys.stdout.write(f"  Veille {watch_id} non vérifiée : {getattr(e, 'message', e)}\n")


# ---------- Tendances ----------

def trends(qs):
    settings = get_settings()
    country = qs.get("country", [""])[0].upper()
    days = 30
    since = (datetime.now() - timedelta(days=days)).isoformat(timespec="seconds")
    with db() as conn:
        rows = conn.execute("SELECT data FROM ads WHERE source = 'meta' AND last_seen >= ?", (since,)).fetchall()
        fav_rows = conn.execute("SELECT media_type, ratio, platform FROM favorites WHERE created_at >= ?", (since,)).fetchall()
        tag_rows = conn.execute(
            "SELECT t.name, t.category, COUNT(*) AS uses FROM favorite_tags ft JOIN tags t ON t.id = ft.tag_id "
            "JOIN favorites f ON f.id = ft.favorite_id WHERE f.created_at >= ? GROUP BY t.id ORDER BY uses DESC", (since,)).fetchall()
    ads = [json.loads(r["data"]) for r in rows]
    if country:
        ads = [a for a in ads if country in a.get("countries", [])]
    for a in ads:
        a["performing"] = is_performing(a, settings)
    perf = [a for a in ads if a["performing"]]

    def share(items, key):
        c = Counter(i.get(key) or "" for i in items)
        return [{"key": k, "count": n} for k, n in c.most_common() if k]

    advertisers = Counter(a.get("page_name") for a in perf if a.get("page_name"))
    ctas = Counter(a.get("cta") for a in perf if a.get("cta"))
    # Angles et hooks déduits du texte des pubs performantes (mêmes règles que les tags automatiques).
    angle_names, hook_names = set(DEFAULT_TAGS["angle"]), set(DEFAULT_TAGS["hook"])
    angles, hooks = Counter(), Counter()
    for a in perf:
        for tag in links.auto_tags(f"{a.get('title', '')} {a.get('body', '')}"):
            if tag in angle_names:
                angles[tag] += 1
            elif tag in hook_names:
                hooks[tag] += 1
    long_runners = sorted(perf, key=lambda a: a["days"], reverse=True)[:8]
    days_sorted = sorted(a["days"] for a in perf)
    return {
        "days": days, "country": country,
        "observed": {
            "total": len(ads), "performing": len(perf),
            "formats_all": share(ads, "media_type"), "formats_perf": share(perf, "media_type"),
            "median_days_perf": days_sorted[len(days_sorted) // 2] if days_sorted else 0,
            "top_advertisers": [{"key": k, "count": n} for k, n in advertisers.most_common(8)],
            "top_ctas": [{"key": k, "count": n} for k, n in ctas.most_common(6)],
            "top_angles": [{"key": k, "count": n} for k, n in angles.most_common(6)],
            "top_hooks": [{"key": k, "count": n} for k, n in hooks.most_common(6)],
            "long_runners": decorate(long_runners, settings),
        },
        "library": {
            "total": len(fav_rows),
            "formats": share([dict(r) for r in fav_rows], "media_type"),
            "ratios": share([dict(r) for r in fav_rows], "ratio"),
            "platforms": share([dict(r) for r in fav_rows], "platform"),
            "tags": [dict(r) for r in tag_rows],
        },
    }


# ---------- Serveur HTTP ----------

ROUTES = [
    ("GET", r"/api/folders", lambda h, m: list_folders()),
    ("POST", r"/api/folders", lambda h, m: save_folder(h.json_body())),
    ("PATCH", r"/api/folders/(\d+)", lambda h, m: save_folder(h.json_body(), int(m[1]))),
    ("DELETE", r"/api/folders/(\d+)", lambda h, m: delete_folder(int(m[1]))),
    ("POST", r"/api/favorites/move", lambda h, m: move_favorites(h.json_body())),
    ("POST", r"/api/quick-add", lambda h, m: quick_add(h.json_body())),
    ("GET", r"/api/tiktok/creator", lambda h, m: tiktok_creator(h.qs)),
    ("GET", r"/api/tiktok/video", lambda h, m: tiktok_video(h.qs)),
    ("GET", r"/api/pinterest/feed", lambda h, m: pinterest_feed_api(h.qs)),
    ("GET", r"/api/pinterest/related", lambda h, m: pinterest_related_api(h.qs)),
    ("POST", r"/api/pinterest/save", lambda h, m: pinterest_save(h.json_body())),
    ("POST", r"/api/pinterest/login", lambda h, m: pinterest_login(h.json_body())),
    ("POST", r"/api/pinterest/logout", lambda h, m: pinterest_logout(h.json_body())),
    ("POST", r"/api/pinterest/login/done", lambda h, m: pinterest_login_done(h.json_body())),
    ("GET", r"/api/pinterest/session", lambda h, m: pinterest_session(h.qs)),
    ("GET", r"/api/pinterest/search", lambda h, m: pinterest_search(h.qs)),
    ("POST", r"/api/tiktok/save", lambda h, m: tiktok_save(h.json_body())),
    ("POST", r"/api/favorites/(\d+)/file", lambda h, m: attach_file(int(m[1]), h.json_body())),
    ("GET", r"/api/watches", lambda h, m: list_watches()),
    ("POST", r"/api/watches", lambda h, m: create_watch(h.json_body())),
    ("DELETE", r"/api/watches/(\d+)", lambda h, m: delete_watch(int(m[1]))),
    ("POST", r"/api/watches/(\d+)/check", lambda h, m: check_watch(int(m[1]))),
    ("GET", r"/api/watches/news", lambda h, m: watch_news()),
    ("POST", r"/api/watches/seen", lambda h, m: mark_news_seen(h.json_body())),
    ("GET", r"/api/trends", lambda h, m: trends(h.qs)),
    ("GET", r"/api/pinterest/trends", lambda h, m: pinterest_trends(h.qs)),
    ("GET", r"/api/google/search", lambda h, m: google_search(h.qs)),
    ("GET", r"/api/google/creative", lambda h, m: google_creative(h.qs)),
    ("GET", r"/api/youtube/popular", lambda h, m: youtube_popular(h.qs)),
    ("POST", r"/api/external/save", lambda h, m: external_save(h.json_body())),
    ("GET", r"/api/meta/search", lambda h, m: meta_search(h.qs)),
    ("POST", r"/api/meta/save", lambda h, m: meta_save(h.json_body())),
    ("GET", r"/api/favorites", lambda h, m: list_favorites(h.qs)),
    ("POST", r"/api/favorites", lambda h, m: create_favorite(h.json_body())),
    ("GET", r"/api/favorites/(\d+)", lambda h, m: get_favorite_by_id(int(m[1]))),
    ("PATCH", r"/api/favorites/(\d+)", lambda h, m: update_favorite(int(m[1]), h.json_body())),
    ("DELETE", r"/api/favorites/(\d+)", lambda h, m: delete_favorite(int(m[1]))),
    ("GET", r"/api/tags", lambda h, m: list_tags()),
    ("POST", r"/api/tags", lambda h, m: create_tag(h.json_body())),
    ("DELETE", r"/api/tags/(\d+)", lambda h, m: delete_tag(int(m[1]))),
    ("GET", r"/api/settings", lambda h, m: get_settings()),
    ("PUT", r"/api/settings", lambda h, m: put_settings(h.json_body())),
    ("GET", r"/api/stats", lambda h, m: get_stats()),
]


def get_favorite_by_id(fav_id):
    with db() as conn:
        return get_favorite(conn, fav_id)


class Handler(BaseHTTPRequestHandler):
    server_version = "Moodads/1.0"

    def log_message(self, fmt, *args):  # journal discret
        if "/api/" in (args[0] if args else ""):
            sys.stdout.write("  " + (fmt % args) + "\n")

    # --- utilitaires
    def json_body(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length > MAX_BODY:
            raise ApiError(413, "Fichier trop lourd (300 Mo maximum).")
        raw = self.rfile.read(length) if length else b"{}"
        try:
            data = json.loads(raw.decode("utf-8") or "{}")
        except (ValueError, UnicodeDecodeError):
            raise ApiError(400, "Requête illisible.")
        if not isinstance(data, dict):
            raise ApiError(400, "Requête illisible.")
        return data

    def send_json(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def handle_api(self, method):
        for verb, pattern, fn in ROUTES:
            if verb != method:
                continue
            m = re.fullmatch(pattern, self.path_only)
            if m:
                try:
                    self.send_json(200, fn(self, m))
                except ApiError as e:
                    self.send_json(e.status, {"error": e.message})
                except Exception as e:  # erreur inattendue
                    sys.stdout.write(f"  Erreur : {e!r}\n")
                    self.send_json(500, {"error": "Erreur interne du serveur."})
                return
        self.send_json(404, {"error": "Route inconnue."})

    def serve_file(self, path, head_only=False):
        ctype = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        size = path.stat().st_size
        start, end, status = 0, size - 1, 200
        rng = self.headers.get("Range")
        if rng and size:
            m = re.match(r"bytes=(\d*)-(\d*)", rng)
            if m:
                if m[1]:
                    start = int(m[1])
                    end = int(m[2]) if m[2] else size - 1
                elif m[2]:
                    start = max(0, size - int(m[2]))
                end = min(end, size - 1)
                if start > end:
                    self.send_response(416)
                    self.send_header("Content-Range", f"bytes */{size}")
                    self.end_headers()
                    return
                status = 206
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(end - start + 1 if size else 0))
        if status == 206:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        if head_only or not size:
            return
        with open(path, "rb") as f:
            f.seek(start)
            remaining = end - start + 1
            try:
                while remaining > 0:
                    chunk = f.read(min(1024 * 256, remaining))
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    remaining -= len(chunk)
            except (ConnectionError, BrokenPipeError):
                pass

    # Hôtes d'images autorisés à passer par Moodads (évite les blocages anti-pistage du navigateur).
    PROXY_HOSTS = re.compile(r"^(i\.pinimg\.com|[\w-]+\.tiktokcdn(-eu|-us)?\.com|scontent[\w.-]*\.fbcdn\.net|"
                             r"tpc\.googlesyndication\.com|i\d?\.ytimg\.com)$")

    def serve_image_proxy(self):
        target = self.qs.get("u", [""])[0]
        host = urlparse(target).hostname or ""
        if not target.startswith("https://") or not self.PROXY_HOSTS.match(host):
            self.send_json(400, {"error": "Image non autorisée."})
            return
        # Cache disque : une image déjà vue est resservie instantanément.
        key = hashlib.sha1(target.encode("utf-8")).hexdigest()
        cached_file = next(IMG_CACHE.glob(key + ".*"), None) if IMG_CACHE.exists() else None
        if cached_file:
            body = cached_file.read_bytes()
            try:
                os.utime(cached_file)  # garde en cache les images encore consultées
            except OSError:
                pass
            ctype = mimetypes.guess_type(cached_file.name)[0] or "image/jpeg"
        else:
            try:
                req = urllib.request.Request(target, headers={"User-Agent": USER_AGENT})
                with urllib.request.urlopen(req, timeout=30) as resp:
                    ctype = resp.headers.get_content_type()
                    if not ctype.startswith("image/"):
                        raise ValueError("pas une image")
                    body = resp.read(15 * 1024 * 1024)
            except Exception:
                self.send_response(404)
                self.end_headers()
                return
            try:
                IMG_CACHE.mkdir(parents=True, exist_ok=True)
                ext = mimetypes.guess_extension(ctype) or ".img"
                (IMG_CACHE / (key + (".jpg" if ext == ".jpe" else ext))).write_bytes(body)
            except OSError:
                pass
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "max-age=86400")
        self.end_headers()
        try:
            self.wfile.write(body)
        except (ConnectionError, BrokenPipeError):
            pass

    def serve_static(self, head_only=False):
        rel = self.path_only
        if rel.startswith("/media/"):
            base, rel = MEDIA, rel[len("/media/"):]
        else:
            base, rel = WEB, rel.lstrip("/") or "index.html"
        target = (base / rel).resolve()
        if not str(target).startswith(str(base.resolve())) or not target.is_file():
            if base is WEB and "." not in Path(rel).name:
                target = WEB / "index.html"
            else:
                self.send_json(404, {"error": "Fichier introuvable."})
                return
        self.serve_file(target, head_only)

    # --- méthodes HTTP
    def parse(self):
        parsed = urlparse(self.path)
        self.path_only = parsed.path
        self.qs = parse_qs(parsed.query)

    def do_GET(self):
        self.parse()
        if self.path_only.startswith("/api/"):
            self.handle_api("GET")
        elif self.path_only == "/img":
            self.serve_image_proxy()
        else:
            self.serve_static()

    def do_HEAD(self):
        self.parse()
        self.serve_static(head_only=True)

    def do_POST(self):
        self.parse()
        self.handle_api("POST")

    def do_PUT(self):
        self.parse()
        self.handle_api("PUT")

    def do_PATCH(self):
        self.parse()
        self.handle_api("PATCH")

    def do_DELETE(self):
        self.parse()
        self.handle_api("DELETE")


def open_browser(url):
    """Ouvre l'app dans le navigateur par défaut (méthode Windows en priorité)."""
    try:
        if hasattr(os, "startfile"):
            os.startfile(url)
            return
    except OSError:
        pass
    if not webbrowser.open(url):
        print(f"  Ouvre manuellement ton navigateur à l'adresse {url}")


def clean_image_cache():
    """Supprime les images en cache non utilisées depuis IMG_CACHE_DAYS jours."""
    if not IMG_CACHE.exists():
        return
    limit = time.time() - IMG_CACHE_DAYS * 86400
    for f in IMG_CACHE.iterdir():
        try:
            if f.stat().st_mtime < limit:
                f.unlink()
        except OSError:
            pass


def main():
    init_db()
    threading.Thread(target=clean_image_cache, daemon=True).start()
    browser.cleanup_orphans(BROWSER_PROFILES)
    url = f"http://localhost:{PORT}"
    try:
        server = ThreadingHTTPServer((HOST, PORT), Handler)
    except OSError:
        print(f"Moodads semble déjà ouvert. Ouverture de {url}")
        open_browser(url)
        return
    print("=" * 52)
    print(f"  Moodads est lancé : {url}")
    print("  Garde cette fenêtre ouverte pendant que tu utilises l'app.")
    print("  Pour arrêter : ferme cette fenêtre (ou Ctrl+C).")
    print("=" * 52)
    if "--no-browser" not in sys.argv:
        threading.Timer(0.8, lambda: open_browser(url)).start()
    if "--no-autocheck" not in sys.argv:
        threading.Thread(target=auto_check_watches, daemon=True).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nMoodads arrêté.")


if __name__ == "__main__":
    main()
