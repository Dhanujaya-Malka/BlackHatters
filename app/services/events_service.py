import json
import uuid
from pathlib import Path
from typing import List, Optional

from fastapi import HTTPException, UploadFile
from sqlalchemy.orm import Session

from app.models import UpcomingEvent

EVENT_POSTER_DIR = Path("app/static/uploads/events")
ALLOWED_IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif"}
MAX_POSTER_BYTES = 10 * 1024 * 1024  # 10 MB


def ensure_default_events(db: Session) -> List[UpcomingEvent]:
    """Seed the two default upcoming CTF events if the table is empty."""
    events = db.query(UpcomingEvent).order_by(UpcomingEvent.id.asc()).all()
    if events:
        return events

    defaults = [
        UpcomingEvent(
            title="Sleigh The Flag 2.0",
            description="Inter-university Capture The Flag. Black Hatters is sending a team of 4.",
            badge_text="Organized by another campus",
            is_hosted=False,
            event_date_label="Dec 12, 2026 · 18:00 start",
            countdown_iso="2026-12-12T18:00:00",
            image_url="/static/img/blakhatz.jpg",
            total_spots=4,
            filled_spots=3,
            team_slots_json=json.dumps(["DhanuX", "Castiel", "GrayWolf"]),
            allow_registration=False,
        ),
        UpcomingEvent(
            title="Black Hatters CTF",
            description="24-hour Jeopardy CTF: Web, Crypto, Forensics, Network & Misc.",
            badge_text="Hosted by Black Hatters",
            is_hosted=True,
            event_date_label="Dec 20, 2026 · 19:00 UTC",
            countdown_iso="2026-12-20T19:00:00",
            image_url=None,
            total_spots=60,
            filled_spots=38,
            team_slots_json=None,
            allow_registration=True,
        ),
    ]
    db.add_all(defaults)
    db.commit()
    return db.query(UpcomingEvent).order_by(UpcomingEvent.id.asc()).all()


async def save_event_poster(file: UploadFile) -> str:
    """Validate and save an uploaded event poster image under /static/uploads/events/."""
    orig = file.filename or "poster.png"
    ext = Path(orig).suffix.lower()
    if ext not in ALLOWED_IMAGE_EXTS:
        raise HTTPException(status_code=400, detail="Poster image must be PNG, JPG, WEBP, or GIF.")

    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="Uploaded poster image is empty.")
    if len(data) > MAX_POSTER_BYTES:
        raise HTTPException(status_code=400, detail="Poster image exceeds 10 MB limit.")

    EVENT_POSTER_DIR.mkdir(parents=True, exist_ok=True)
    name = f"{uuid.uuid4().hex}{ext}"
    (EVENT_POSTER_DIR / name).write_bytes(data)
    return f"/static/uploads/events/{name}"


def delete_event_poster(image_url: Optional[str]) -> None:
    """Delete a previously uploaded local event poster if it lives in /static/uploads/events/."""
    if not image_url or not image_url.startswith("/static/uploads/events/"):
        return
    filename = Path(image_url).name
    target = EVENT_POSTER_DIR / filename
    if target.is_file():
        target.unlink(missing_ok=True)


PROFILE_MEDIA_DIR = Path("app/static/uploads/profiles")
MAX_PROFILE_MEDIA_BYTES = 8 * 1024 * 1024  # 8 MB


async def save_user_media(file: UploadFile, kind: str) -> str:
    """Validate and save a user avatar or banner image under /static/uploads/profiles/."""
    orig = file.filename or "image.png"
    ext = Path(orig).suffix.lower()
    if ext not in ALLOWED_IMAGE_EXTS:
        raise HTTPException(status_code=400, detail="Image must be PNG, JPG, WEBP, or GIF.")

    data = await file.read()
    if not data:
        raise HTTPException(status_code=400, detail="Uploaded image is empty.")
    if len(data) > MAX_PROFILE_MEDIA_BYTES:
        raise HTTPException(status_code=400, detail="Image exceeds 8 MB limit.")

    PROFILE_MEDIA_DIR.mkdir(parents=True, exist_ok=True)
    name = f"{kind}_{uuid.uuid4().hex}{ext}"
    (PROFILE_MEDIA_DIR / name).write_bytes(data)
    return f"/static/uploads/profiles/{name}"


def delete_user_media(image_url: Optional[str]) -> None:
    """Delete a previously uploaded user avatar/banner under /static/uploads/profiles/."""
    if not image_url or not image_url.startswith("/static/uploads/profiles/"):
        return
    filename = Path(image_url).name
    target = PROFILE_MEDIA_DIR / filename
    if target.is_file():
        target.unlink(missing_ok=True)
