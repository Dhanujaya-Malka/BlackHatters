import hashlib
import hmac
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

import bcrypt
import jwt
from fastapi import HTTPException, Request, Response, status

from app.config import settings


def hash_password(password: str) -> str:
    """Hash a plaintext password using bcrypt (cost factor 12)."""
    pw_bytes = password.encode("utf-8")
    if len(pw_bytes) > 72:
        raise ValueError("Password must not exceed 72 bytes.")
    salt = bcrypt.gensalt(rounds=12)
    return bcrypt.hashpw(pw_bytes, salt).decode("utf-8")


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Verify a plaintext password against its stored bcrypt hash."""
    try:
        pw_bytes = plain_password.encode("utf-8")
        if len(pw_bytes) > 72:
            return False
        return bcrypt.checkpw(pw_bytes, hashed_password.encode("utf-8"))
    except Exception:
        return False


def create_access_token(user_id: int, role: str) -> str:
    """Create a signed HS256 JWT token for session cookies."""
    now = datetime.now(timezone.utc)
    expire = now + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    payload = {
        "sub": str(user_id),
        "role": role,
        "iat": int(now.timestamp()),
        "exp": int(expire.timestamp()),
        "jti": secrets.token_hex(16),
    }
    return jwt.encode(payload, settings.SECRET_KEY, algorithm=settings.ALGORITHM)


def decode_access_token(token: str) -> Optional[dict]:
    """Decode and validate an access JWT. Returns None on failure or expiry."""
    try:
        payload = jwt.decode(
            token,
            settings.SECRET_KEY,
            algorithms=[settings.ALGORITHM],
            options={"require": ["sub", "exp", "iat"]},
        )
        return payload
    except jwt.PyJWTError:
        return None


# ---------------------------------------------------------------------------
# HMAC-Signed Double-Submit CSRF Protection
# ---------------------------------------------------------------------------

def _sign_csrf(nonce: str) -> str:
    sig = hmac.new(
        settings.SECRET_KEY.encode("utf-8"),
        nonce.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    return f"{nonce}.{sig}"


def verify_csrf_token_value(token: Optional[str]) -> bool:
    """Validate format and HMAC signature of a CSRF token."""
    if not token or "." not in token:
        return False
    parts = token.split(".", 1)
    if len(parts) != 2:
        return False
    nonce, sig = parts
    if not nonce or not sig:
        return False
    expected = _sign_csrf(nonce)
    return hmac.compare_digest(token, expected)


def get_or_create_csrf_token(request: Request) -> str:
    """Return existing valid CSRF token from cookie, or generate a new signed one."""
    existing = request.cookies.get(settings.CSRF_COOKIE_NAME)
    if verify_csrf_token_value(existing):
        return existing  # type: ignore[return-value]
    return _sign_csrf(secrets.token_urlsafe(24))


def attach_csrf_cookie(response: Response, token: str) -> None:
    """Attach CSRF token cookie readable by same-origin JS for X-CSRF-Token header."""
    response.set_cookie(
        key=settings.CSRF_COOKIE_NAME,
        value=token,
        httponly=False,  # Intentional: double-submit token read by same-origin fetch()
        samesite="lax",
        secure=settings.COOKIE_SECURE,
        max_age=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        path="/",
    )


def set_session_cookie(response: Response, token: str) -> None:
    """Attach HttpOnly, SameSite=Lax JWT session cookie."""
    response.set_cookie(
        key=settings.COOKIE_NAME,
        value=token,
        httponly=True,
        samesite="lax",
        secure=settings.COOKIE_SECURE,
        max_age=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        path="/",
    )


def clear_session_cookie(response: Response) -> None:
    """Clear the authentication cookie on logout."""
    response.delete_cookie(key=settings.COOKIE_NAME, path="/")


async def enforce_csrf(request: Request) -> None:
    """
    Verify HMAC-signed double-submit CSRF token on state-changing requests.
    Accepts either X-CSRF-Token header (fetch/API) or csrf_token form field.
    """
    cookie_token = request.cookies.get(settings.CSRF_COOKIE_NAME)
    if not verify_csrf_token_value(cookie_token):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Missing or invalid CSRF cookie.",
        )

    submitted_token = request.headers.get("X-CSRF-Token")
    if not submitted_token:
        content_type = request.headers.get("content-type", "")
        if "application/x-www-form-urlencoded" in content_type or "multipart/form-data" in content_type:
            form = await request.form()
            raw_val = form.get("csrf_token")
            submitted_token = raw_val if isinstance(raw_val, str) else None

    if not submitted_token or not hmac.compare_digest(cookie_token, submitted_token):  # type: ignore[arg-type]
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="CSRF token mismatch.",
        )


def sanitize_csv_cell(value: Any) -> str:
    """
    Neutralize CSV / Excel Formula Injection (CWE-1236) by prefixing dangerous leading chars.
    """
    text = "" if value is None else str(value)
    if text and text[0] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + text
    return text
