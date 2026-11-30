"""Essais de voix à comparer (même phrase, plusieurs voix) : build/video/voice-samples/*.mp3"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import voice  # noqa: E402

OUT = Path(__file__).resolve().parents[2] / "build" / "video" / "voice-samples"
TEXT = ("Tu cherches de l'inspiration pour tes pubs ? Avec Moodads, tu retrouves tout au même endroit. "
        "Tape une marque, choisis ton pays… et voilà, les pubs qui marchent en ce moment.")
VOICES = [("1-Sarah", "EXAVITQu4vr4xnSDxMaL"), ("2-Jessica", "cgSgspJ2msm6clMCkdW9"),
          ("3-Laura", "FGY2WhTYpPnrIDTdsKH5"), ("4-Lily", "pFZP5JQG7iQjIQuC4Bku")]

if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    for name, vid in VOICES:
        try:
            voice.synth_timed(TEXT, vid, OUT / f"{name}-v3.mp3")
            print("ok", name)
        except SystemExit as e:
            print("échec", name, e)
