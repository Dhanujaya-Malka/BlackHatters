import os
from typing import Optional

from fastapi import Depends, FastAPI, Request
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from slowapi.errors import RateLimitExceeded
from sqlalchemy.orm import Session
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.config import settings
from app.database import Base, SessionLocal, engine, get_db
from app.dependencies import get_ctf_config, get_current_user_optional
from app.models import CTFConfig, User
from app.routers import admin, audio, auth, challenges, notifications, scoreboard, threats
from app.services.rate_limit import get_client_ip, limiter
from app.services.security import attach_csrf_cookie, decode_access_token, get_or_create_csrf_token
from app.services.threat_detector import detect_bot_or_ai_ua, record_threat

# Ensure schema tables and uploads folder exist
Base.metadata.create_all(bind=engine)
os.makedirs(settings.UPLOAD_DIR, exist_ok=True)
os.makedirs("app/static/uploads/profiles", exist_ok=True)
os.makedirs("app/static/uploads/events", exist_ok=True)

from sqlalchemy import inspect as _sa_inspect, text as _sa_text
from datetime import timedelta as _timedelta
from app.models import utcnow as _utcnow
_insp = _sa_inspect(engine)
if "users" in _insp.get_table_names():
    _ucols = {c["name"] for c in _insp.get_columns("users")}
    for _col in ("avatar_url", "banner_url"):
        if _col not in _ucols:
            with engine.begin() as _conn:
                _conn.execute(_sa_text(f"ALTER TABLE users ADD COLUMN {_col} VARCHAR(255)"))
    if "suspended_until" not in _ucols:
        with engine.begin() as _conn:
            _conn.execute(_sa_text("ALTER TABLE users ADD COLUMN suspended_until TIMESTAMP"))
            _conn.execute(_sa_text("ALTER TABLE users ADD COLUMN suspension_reason TEXT"))
            _conn.execute(_sa_text("ALTER TABLE users ADD COLUMN suspension_days INTEGER"))
    if "grace_until" not in _ucols:
        with engine.begin() as _conn:
            _conn.execute(_sa_text("ALTER TABLE users ADD COLUMN grace_until TIMESTAMP"))
    if "must_change_password" not in _ucols:
        with engine.begin() as _conn:
            _conn.execute(_sa_text("ALTER TABLE users ADD COLUMN must_change_password BOOLEAN NOT NULL DEFAULT FALSE"))
if "challenges" in _insp.get_table_names():
    _ccols = {c["name"] for c in _insp.get_columns("challenges")}
    if "expires_at" not in _ccols:
        _default_exp = _utcnow() + _timedelta(days=15)
        with engine.begin() as _conn:
            _conn.execute(_sa_text("ALTER TABLE challenges ADD COLUMN expires_at TIMESTAMP"))
            _conn.execute(_sa_text("UPDATE challenges SET expires_at = :exp WHERE expires_at IS NULL"), {"exp": _default_exp})
if "ctf_config" in _insp.get_table_names():
    _cfg_cols = {c["name"] for c in _insp.get_columns("ctf_config")}
    if "season_number" not in _cfg_cols:
        with engine.begin() as _conn:
            _conn.execute(_sa_text("ALTER TABLE ctf_config ADD COLUMN season_number INTEGER NOT NULL DEFAULT 1"))
            _conn.execute(_sa_text("ALTER TABLE ctf_config ADD COLUMN season_started_at TIMESTAMP"))
            _conn.execute(_sa_text("ALTER TABLE ctf_config ADD COLUMN season_duration_days INTEGER NOT NULL DEFAULT 45"))
            _conn.execute(_sa_text("UPDATE ctf_config SET season_started_at = :now WHERE season_started_at IS NULL"), {"now": _utcnow()})
    if "require_kali_for_challenges" not in _cfg_cols:
        with engine.begin() as _conn:
            _conn.execute(_sa_text("ALTER TABLE ctf_config ADD COLUMN require_kali_for_challenges BOOLEAN NOT NULL DEFAULT TRUE"))
if "upcoming_events" in _insp.get_table_names():
    _ev_cols = {c["name"] for c in _insp.get_columns("upcoming_events")}
    if "entry_fee_lkr" not in _ev_cols:
        with engine.begin() as _conn:
            _conn.execute(_sa_text("ALTER TABLE upcoming_events ADD COLUMN entry_fee_lkr INTEGER NOT NULL DEFAULT 0"))
            _conn.execute(_sa_text("ALTER TABLE upcoming_events ADD COLUMN min_players INTEGER NOT NULL DEFAULT 0"))
            _conn.execute(_sa_text("ALTER TABLE upcoming_events ADD COLUMN registration_note TEXT"))

app = FastAPI(
    title=settings.APP_NAME,
    description="BlackHatters Cybersecurity CTF Practice Arena",
    version="2.0.0",
    docs_url="/docs" if settings.DEBUG else None,
    redoc_url="/redoc" if settings.DEBUG else None,
    openapi_url="/openapi.json" if settings.DEBUG else None,
)

app.state.limiter = limiter
app.mount("/static", StaticFiles(directory="app/static"), name="static")
templates = Jinja2Templates(directory="app/templates")

# Register modular routers
app.include_router(auth.router)
app.include_router(challenges.router)
app.include_router(scoreboard.router)
app.include_router(notifications.router)
app.include_router(threats.router)
app.include_router(audio.router)
app.include_router(admin.router)


@app.middleware("http")
async def security_headers_middleware(request: Request, call_next):
    """Attach hardened HTTP security headers on every response."""
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; "
        "script-src 'self'; "
        "style-src 'self' 'unsafe-inline'; "
        "img-src 'self' data:; "
        "media-src 'self'; "
        "font-src 'self'; "
        "connect-src 'self'; "
        "object-src 'none'; "
        "base-uri 'self'; "
        "frame-ancestors 'none'; "
        "form-action 'self'"
    )
    if response.headers.get("content-type", "").startswith("text/html"):
        response.headers["Cache-Control"] = "no-store, max-age=0"
    return response


@app.exception_handler(RateLimitExceeded)
async def rate_limit_handler(request: Request, exc: RateLimitExceeded):
    db = SessionLocal()
    try:
        ua = request.headers.get("user-agent") or ""
        ip = get_client_ip(request)
        user_obj = None
        token = request.cookies.get(settings.COOKIE_NAME)
        if token:
            payload_data = decode_access_token(token)
            if payload_data and payload_data.get("sub"):
                try:
                    user_obj = db.query(User).filter(User.id == int(payload_data["sub"])).first()
                except (TypeError, ValueError):
                    user_obj = None
        sig = detect_bot_or_ai_ua(ua)
        if sig:
            record_threat(
                db,
                threat_type="AI_AGENT_OR_BOT",
                title="AUTOMATED RATE-LIMIT BREACH",
                details=f"Automated client ({sig}) exceeded rate limit on {request.url.path}.",
                user=user_obj,
                ip_address=ip,
                user_agent=ua,
            )
        else:
            record_threat(
                db,
                threat_type="BRUTE_FORCE_ATTEMPT",
                title="RATE LIMIT EXCEEDED (POSSIBLE BRUTE-FORCE)",
                details=f"IP {ip or 'unknown'} hit rate limit on {request.method} {request.url.path}.",
                user=user_obj,
                ip_address=ip,
                user_agent=ua,
            )
    except Exception:
        pass
    finally:
        db.close()

    return JSONResponse(
        status_code=429,
        content={"detail": "Rate limit exceeded. Slow down and try again shortly."},
    )


@app.exception_handler(StarletteHTTPException)
async def custom_http_exception_handler(request: Request, exc: StarletteHTTPException):
    if request.url.path.startswith("/api/"):
        return JSONResponse({"detail": exc.detail}, status_code=exc.status_code)

    if exc.status_code in (403, 404):
        return templates.TemplateResponse(
            request=request,
            name="404.html",
            context={
                "title": f"{exc.status_code} // Restricted",
                "status_code": exc.status_code,
                "detail": "Access denied." if exc.status_code == 403 else "Node not found.",
                "path": request.url.path,
                "current_user": None,
                "hidden_login_path": settings.HIDDEN_LOGIN_PATH,
            },
            status_code=exc.status_code,
        )
    return JSONResponse({"detail": exc.detail}, status_code=exc.status_code)


@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    """Suppress stack traces and internal error details in production."""
    detail = str(exc) if settings.DEBUG else "Internal server error."
    return JSONResponse({"detail": detail}, status_code=500)


@app.get("/favicon.ico", include_in_schema=False)
def favicon():
    return FileResponse("app/static/img/logo-icon-transparent.png")


@app.get("/", response_class=HTMLResponse)
def index(
    request: Request,
    user: Optional[User] = Depends(get_current_user_optional),
    config: CTFConfig = Depends(get_ctf_config),
    db: Session = Depends(get_db),
):
    csrf_token = get_or_create_csrf_token(request)
    response = templates.TemplateResponse(
        request=request,
        name="index.html",
        context={
            "title": config.title if config else settings.APP_NAME,
            "current_user": user,
            "config": config,
            "csrf_token": csrf_token,
            "hidden_login_path": settings.HIDDEN_LOGIN_PATH,
        },
    )
    attach_csrf_cookie(response, csrf_token)
    return response


@app.get("/health")
def health_check():
    return {"status": "ok", "app": settings.APP_NAME}
