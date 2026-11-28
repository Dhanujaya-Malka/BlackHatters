from typing import Optional
from fastapi import Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.models import CTFConfig, User, UserSession
from app.services.rate_limit import get_client_ip
from app.services.security import decode_access_token
from app.services.threat_detector import (
    DEFAULT_CTF_RULES,
    detect_bot_or_ai_ua,
    record_threat,
    touch_session_and_check_concurrent,
)


def get_ctf_config(db: Session = Depends(get_db)) -> CTFConfig:
    """Fetch singleton CTFConfig row, creating a default record if missing."""
    config = db.query(CTFConfig).first()
    if not config:
        config = CTFConfig(
            id=1,
            title=settings.APP_NAME,
            user_mode=settings.CTF_MODE if settings.CTF_MODE in ("users", "teams") else "users",
            is_paused=False,
            is_frozen=False,
            ai_hints_enabled=False,
            ai_hint_cost=5,
            ai_hint_limit_per_user=5,
            ctf_rules=DEFAULT_CTF_RULES,
        )
        db.add(config)
        db.commit()
        db.refresh(config)
    return config


def get_current_user_optional(
    request: Request,
    db: Session = Depends(get_db),
) -> Optional[User]:
    """Extract and validate authenticated user from HttpOnly JWT cookie."""
    token = request.cookies.get(settings.COOKIE_NAME)
    if not token:
        return None
    payload = decode_access_token(token)
    if not payload:
        return None
    try:
        user_id = int(payload["sub"])
    except (KeyError, TypeError, ValueError):
        return None

    jti = payload.get("jti")
    if jti:
        sess = db.query(UserSession).filter(UserSession.jti == str(jti)).first()
        if sess and not sess.is_active:
            return None

    user = db.query(User).filter(User.id == user_id).first()
    if not user or user.is_banned or not user.is_verified:
        return None
    if user.team and user.team.is_banned:
        return None

    ua = request.headers.get("user-agent") or ""
    ip = get_client_ip(request)
    if jti:
        touch_session_and_check_concurrent(db, user, str(jti), ip, ua)
    sig = detect_bot_or_ai_ua(ua)
    if sig:
        record_threat(
            db,
            threat_type="AI_AGENT_OR_BOT",
            title="AUTOMATED AGENT OR BOT DETECTED",
            details=f"Suspicious automated client signature ({sig}) detected on active session for operator '{user.username}'.",
            user=user,
            ip_address=ip,
            user_agent=ua,
        )
    return user


def require_user_api(
    user: Optional[User] = Depends(get_current_user_optional),
) -> User:
    """Require authenticated user for API endpoints (returns 401 when missing)."""
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required.",
        )
    return user


def require_user_page(
    user: Optional[User] = Depends(get_current_user_optional),
) -> User:
    """
    Require authenticated user for HTML pages.
    Returns 404 (stealth mode) to unauthenticated requests so hidden CTF pages
    cannot be enumerated before logging in through the hidden gate.
    """
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not Found")
    return user


def require_admin_api(
    request: Request,
    user: User = Depends(require_user_api),
    db: Session = Depends(get_db),
) -> User:
    """Strictly enforce admin role on server for API endpoints."""
    if user.role != "admin":
        record_threat(
            db,
            threat_type="ADMIN_PROBE",
            title="UNAUTHORIZED ADMIN ACCESS ATTEMPT",
            details=f"Operator '{user.username}' attempted restricted admin API call: {request.method} {request.url.path}.",
            user=user,
            ip_address=get_client_ip(request),
            user_agent=request.headers.get("user-agent"),
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin privileges required.",
        )
    return user


def require_admin_page(
    request: Request,
    user: User = Depends(require_user_page),
    db: Session = Depends(get_db),
) -> User:
    """Strictly enforce admin role on server for HTML admin pages."""
    if user.role != "admin":
        record_threat(
            db,
            threat_type="ADMIN_PROBE",
            title="UNAUTHORIZED ADMIN ACCESS ATTEMPT",
            details=f"Operator '{user.username}' attempted to access restricted admin portal: {request.url.path}.",
            user=user,
            ip_address=get_client_ip(request),
            user_agent=request.headers.get("user-agent"),
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin privileges required.",
        )
    return user
