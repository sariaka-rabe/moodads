"""Navigateur invisible partagé par les collecteurs.

Edge (ou Chrome) charge une page publique avec un profil réservé à Moodads,
jamais le profil personnel de l'utilisateur, puis renvoie le HTML final.
Aucune protection anti-robot n'est contournée : si un site refuse, on s'arrête.
"""

import os
import subprocess
import threading
from pathlib import Path

# Un même profil ne peut servir qu'à un navigateur à la fois (sinon Edge renvoie une page vide).
_LOCKS = {}
_LOCKS_GUARD = threading.Lock()


def _lock_for(profile_dir):
    key = str(Path(profile_dir).resolve()).lower()
    with _LOCKS_GUARD:
        return _LOCKS.setdefault(key, threading.Lock())

BROWSER_CANDIDATES = [
    r"%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe",
    r"%ProgramFiles%\Microsoft\Edge\Application\msedge.exe",
    r"%ProgramFiles%\Google\Chrome\Application\chrome.exe",
    r"%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe",
    r"%LocalAppData%\Google\Chrome\Application\chrome.exe",
]


class SourceError(Exception):
    """Erreur affichable telle quelle à l'utilisateur."""


def kill_tree(pid):
    """Arrête un processus et tous ses sous-processus (Windows)."""
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        subprocess.run(["taskkill", "/PID", str(pid), "/T", "/F"], capture_output=True, timeout=15, creationflags=flags)
    except Exception:
        pass


def cleanup_orphans(profiles_root):
    """Au lancement : arrête les navigateurs invisibles de Moodads restés ouverts (ex. après un plantage)."""
    if os.name != "nt":
        return
    root = str(Path(profiles_root).resolve()).replace("'", "''")
    script = (f"Get-CimInstance Win32_Process -Filter \"Name='msedge.exe' or Name='chrome.exe'\" | "
              f"Where-Object {{ $_.CommandLine -like '*--headless*' -and $_.CommandLine -like '*{root}*' }} | "
              f"ForEach-Object {{ $_.ProcessId }}")
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        res = subprocess.run(["powershell", "-NoProfile", "-Command", script], capture_output=True,
                             timeout=30, creationflags=flags)
        for pid in res.stdout.decode(errors="ignore").split():
            if pid.isdigit():
                kill_tree(int(pid))
    except Exception:
        pass


def find_browser():
    for raw in BROWSER_CANDIDATES:
        path = os.path.expandvars(raw)
        if os.path.isfile(path):
            return path
    raise SourceError("Microsoft Edge ou Google Chrome est nécessaire pour cette recherche, "
                      "et aucun des deux n'a été trouvé sur ce PC.")


def fetch_page(url, profile_dir, timeout=90, budget_ms=9000, site="la source"):
    """Charge la page dans un navigateur invisible et renvoie son HTML."""
    browser = find_browser()
    Path(profile_dir).mkdir(parents=True, exist_ok=True)
    args = [
        browser, "--headless=new", "--disable-gpu", "--no-first-run",
        "--no-default-browser-check", "--disable-extensions", "--mute-audio",
        f"--user-data-dir={profile_dir}", "--lang=fr-FR",
        f"--virtual-time-budget={budget_ms}", "--dump-dom", url,
    ]
    flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    with _lock_for(profile_dir):
        proc = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, creationflags=flags)
        try:
            out, _ = proc.communicate(timeout=timeout)
        except subprocess.TimeoutExpired:
            kill_tree(proc.pid)  # sinon les sous-processus d'Edge gardent le profil verrouillé
            try:
                proc.communicate(timeout=10)
            except Exception:
                pass
            raise SourceError(f"{site} a mis trop de temps à répondre. Réessaie dans un instant.")
    html = out.decode("utf-8", errors="replace")
    if not html.strip():
        raise SourceError(f"La page de {site} est vide ou a refusé l'accès. Vérifie ta connexion Internet.")
    return html
