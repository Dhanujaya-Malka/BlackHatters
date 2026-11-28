import re
import uuid
from pathlib import Path
from typing import Tuple

from fastapi import HTTPException, UploadFile, status

from app.config import settings


def get_allowed_extensions() -> set[str]:
    return {
        ext.strip().lower()
        for ext in settings.ALLOWED_UPLOAD_EXTENSIONS.split(",")
        if ext.strip()
    }


def sanitize_display_filename(filename: str) -> str:
    """Extract base filename and strip unsafe characters."""
    base = Path(filename or "attachment").name
    cleaned = re.sub(r"[^A-Za-z0-9._\-]", "_", base)
    return cleaned[:120] or "attachment"


async def validate_and_save_upload(upload: UploadFile) -> Tuple[str, str, int]:
    """
    Validate file extension and stream to disk while enforcing size cap.
    Returns (stored_filename, original_filename, size_bytes).
    """
    if not upload.filename:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded file has no filename.",
        )

    original_name = sanitize_display_filename(upload.filename)
    ext = Path(original_name).suffix.lower()
    if ext not in get_allowed_extensions():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"File extension '{ext or '(none)'}' is not allowed.",
        )

    upload_dir = Path(settings.UPLOAD_DIR).resolve()
    upload_dir.mkdir(parents=True, exist_ok=True)

    stored_name = f"{uuid.uuid4().hex}{ext}"
    dest_path = (upload_dir / stored_name).resolve()
    if dest_path.parent != upload_dir:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid upload destination.",
        )

    max_bytes = settings.MAX_UPLOAD_SIZE_MB * 1024 * 1024
    total_size = 0
    chunk_size = 64 * 1024

    try:
        with open(dest_path, "wb") as fh:
            while True:
                chunk = await upload.read(chunk_size)
                if not chunk:
                    break
                total_size += len(chunk)
                if total_size > max_bytes:
                    raise HTTPException(
                        status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                        detail=f"File exceeds {settings.MAX_UPLOAD_SIZE_MB} MB limit.",
                    )
                fh.write(chunk)
    except HTTPException:
        if dest_path.exists():
            dest_path.unlink(missing_ok=True)
        raise
    except Exception as exc:
        if dest_path.exists():
            dest_path.unlink(missing_ok=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to store uploaded file.",
        ) from exc

    if total_size == 0:
        dest_path.unlink(missing_ok=True)
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Empty files are not allowed.",
        )

    return stored_name, original_name, total_size


def safe_resolve_upload_path(stored_filename: str) -> Path:
    """Resolve stored filename safely within UPLOAD_DIR, blocking path traversal."""
    upload_dir = Path(settings.UPLOAD_DIR).resolve()
    candidate = (upload_dir / Path(stored_filename).name).resolve()
    if candidate.parent != upload_dir or not candidate.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="File not found.")
    return candidate


def delete_stored_file(stored_filename: str) -> None:
    """Delete a file safely from UPLOAD_DIR if present."""
    upload_dir = Path(settings.UPLOAD_DIR).resolve()
    candidate = (upload_dir / Path(stored_filename).name).resolve()
    if candidate.parent == upload_dir and candidate.is_file():
        candidate.unlink(missing_ok=True)
