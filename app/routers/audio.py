import re
from pathlib import Path
from typing import List

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse

from app.config import settings

router = APIRouter()

ALLOWED_AUDIO_EXTS = {".mp3", ".ogg", ".wav", ".m4a", ".flac"}


def _natural_sort_key(name: str):
    """Sort filenames in human/numeric order so Part 1..Part 5..Part 10 play sequentially."""
    return [(0, int(tok)) if tok.isdigit() else (1, tok) for tok in re.split(r"(\d+)", name.lower())]


def _get_music_files() -> List[Path]:
    music_dir = Path(settings.MUSIC_DIR).resolve()
    if not music_dir.is_dir():
        return []
    return [
        p for p in sorted(music_dir.iterdir(), key=lambda x: _natural_sort_key(x.name))
        if p.is_file() and p.suffix.lower() in ALLOWED_AUDIO_EXTS
    ]


@router.get("/api/audio/playlist")
def get_audio_playlist():
    """Return available tracks from the server's music directory."""
    tracks = _get_music_files()
    return {
        "tracks": [
            {
                "id": idx,
                "name": p.stem,
                "url": f"/media/music/{idx}",
            }
            for idx, p in enumerate(tracks)
        ]
    }


@router.get("/media/music/{track_id}")
def stream_music_track(track_id: int):
    """Stream an audio track by validated integer index (supports HTTP Range seeking)."""
    tracks = _get_music_files()
    if track_id < 0 or track_id >= len(tracks):
        raise HTTPException(status_code=404, detail="Audio track not found.")

    path = tracks[track_id]
    ext = path.suffix.lower()
    mime_map = {
        ".mp3": "audio/mpeg",
        ".ogg": "audio/ogg",
        ".wav": "audio/wav",
        ".m4a": "audio/mp4",
        ".flac": "audio/flac",
    }
    return FileResponse(
        path=path,
        media_type=mime_map.get(ext, "audio/mpeg"),
        headers={"X-Content-Type-Options": "nosniff"},
    )
