import re
import secrets
from typing import Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, Response, UploadFile, status
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse
from fastapi.templating import Jinja2Templates
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.dependencies import (
    get_ctf_config,
    get_current_user_optional,
    require_user_api,
    require_user_page,
)
from app.models import CTFConfig, LoginLog, Solve, SuspensionAppeal, Team, User, utcnow
from app.services.email_service import format_suspension_message
from app.services.events_service import delete_user_media, save_user_media
from app.services.notifications_service import create_event
from app.services.rate_limit import get_client_ip, limiter
from app.services.scoring import ensure_active_season, get_entity_score, get_scoreboard_data
from app.services.security import (
    attach_csrf_cookie,
    clear_session_cookie,
    create_access_token,
    decode_access_token,
    enforce_csrf,
    get_or_create_csrf_token,
    hash_password,
    set_session_cookie,
    verify_password,
)
from app.services.threat_detector import (
    deactivate_session,
    detect_bot_or_ai_ua,
    record_threat,
    register_session_on_login,
)

router = APIRouter()
templates = Jinja2Templates(directory="app/templates")

USERNAME_RE = re.compile(r"^[a-zA-Z0-9_]{3,30}$")
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
DUMMY_BCRYPT_HASH = hash_password("timing_side_channel_padding_secret")


class LoginPayload(BaseModel):
    username: str = Field(..., min_length=1, max_length=120)
    password: str = Field(..., min_length=1, max_length=72)


class RegisterPayload(BaseModel):
    username: str = Field(..., min_length=3, max_length=30)
    email: str = Field(..., min_length=5, max_length=120)
    password: str = Field(..., min_length=6, max_length=72)
    team_name: Optional[str] = Field(default=None, max_length=100)
    invite_code: Optional[str] = Field(default=None, max_length=64)


class TeamActionPayload(BaseModel):
    action: str  # "create" or "join"
    team_name: Optional[str] = Field(default=None, max_length=100)
    invite_code: Optional[str] = Field(default=None, max_length=64)


@router.get(settings.HIDDEN_LOGIN_PATH, response_class=HTMLResponse)
def hidden_gate_page(
    request: Request,
    user: Optional[User] = Depends(get_current_user_optional),
    config: CTFConfig = Depends(get_ctf_config),
):
    """
    Hidden access gate (stealth login & registration portal).
    Not linked publicly from the unauthenticated landing page.
    """
    if user:
        return RedirectResponse(url="/challenges", status_code=status.HTTP_302_FOUND)

    csrf_token = get_or_create_csrf_token(request)
    response = templates.TemplateResponse(
        request=request,
        name="gate.html",
        context={
            "title": "Access Gate",
            "config": config,
            "current_user": None,
            "csrf_token": csrf_token,
        },
    )
    attach_csrf_cookie(response, csrf_token)
    return response


def _record_login_log(
    db: Session,
    request: Request,
    identifier: str,
    success: bool,
    user_id: Optional[int] = None,
) -> None:
    ua = (request.headers.get("user-agent") or "")[:250]
    db.add(
        LoginLog(
            user_id=user_id,
            identifier=identifier[:120],
            success=success,
            ip_address=get_client_ip(request),
            user_agent=ua,
        )
    )
    db.commit()


@router.post("/api/auth/login")
@limiter.limit(settings.RATELIMIT_LOGIN)
async def api_login(
    request: Request,
    payload: LoginPayload,
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    identifier = payload.username.strip()
    ua = request.headers.get("user-agent") or ""
    ip = get_client_ip(request)
    user = (
        db.query(User)
        .filter((User.username == identifier) | (User.email == identifier.lower()))
        .first()
    )
    sig = detect_bot_or_ai_ua(ua)
    if sig:
        record_threat(
            db,
            threat_type="AI_AGENT_OR_BOT",
            title="AUTOMATED AGENT ON AUTH GATE",
            details=f"Automated client signature ({sig}) probed login gate for '{identifier}'.",
            user=user,
            ip_address=ip,
            user_agent=ua,
        )
    if not user:
        verify_password(payload.password, DUMMY_BCRYPT_HASH)
        _record_login_log(db, request, identifier, False, None)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid callsign or password.",
        )
    if not verify_password(payload.password, user.password_hash):
        _record_login_log(db, request, identifier, False, user.id)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid callsign or password.",
        )

    if user.is_banned and user.suspended_until and utcnow() >= user.suspended_until:
        user.is_banned = False
        user.suspended_until = None
        user.suspension_reason = None
        user.suspension_days = None
        db.commit()

    if user.is_banned:
        _record_login_log(db, request, identifier, False, user.id)
        if user.suspended_until or user.suspension_reason:
            detail_msg = format_suspension_message(
                user.username,
                user.suspension_days,
                user.suspended_until,
                user.suspension_reason or "Violation of platform fair-play rules.",
            )
        else:
            detail_msg = "This account has been suspended."
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=detail_msg,
        )

    if not user.is_verified:
        _record_login_log(db, request, identifier, False, user.id)
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account pending verification. An admin must approve your account in the Admin Portal first.",
        )

    if user.team and user.team.is_banned:
        _record_login_log(db, request, identifier, False, user.id)
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your team has been suspended.",
        )

    _record_login_log(db, request, identifier, True, user.id)
    token = create_access_token(user.id, user.role)
    payload_data = decode_access_token(token) or {}
    jti = str(payload_data.get("jti") or "")
    if jti:
        register_session_on_login(db, user, jti, ip, ua)
    csrf_token = get_or_create_csrf_token(request)
    must_change = bool(getattr(user, "must_change_password", False))
    dest = "/profile?reset=1#password-panel" if must_change else "/challenges"
    resp = JSONResponse({
        "ok": True,
        "username": user.username,
        "role": user.role,
        "must_change_password": must_change,
        "redirect": dest,
    })
    set_session_cookie(resp, token)
    attach_csrf_cookie(resp, csrf_token)
    return resp


class ChangePasswordPayload(BaseModel):
    current_password: str = Field(default="", max_length=72)
    new_password: str = Field(..., min_length=6, max_length=72)
    confirm_password: str = Field(..., min_length=6, max_length=72)


@router.post("/api/auth/change-password")
async def api_change_password(
    payload: ChangePasswordPayload,
    user: User = Depends(require_user_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    """Allow an operator to set their own new password (verifies current password unless admin-reset pending)."""
    must_change = bool(getattr(user, "must_change_password", False))
    if not must_change:
        if not payload.current_password or not verify_password(payload.current_password, user.password_hash):
            raise HTTPException(status_code=400, detail="Current password is incorrect.")
    if payload.new_password != payload.confirm_password:
        raise HTTPException(status_code=400, detail="New passwords do not match.")
    if len(payload.new_password.encode("utf-8")) > 72:
        raise HTTPException(status_code=400, detail="Password must be at most 72 bytes.")
    user.password_hash = hash_password(payload.new_password)
    user.must_change_password = False
    db.commit()
    return {"ok": True, "redirect": "/challenges"}


@router.post("/api/auth/register")
@limiter.limit(settings.RATELIMIT_LOGIN)
async def api_register(
    request: Request,
    payload: RegisterPayload,
    db: Session = Depends(get_db),
    config: CTFConfig = Depends(get_ctf_config),
    _: None = Depends(enforce_csrf),
):
    username = payload.username.strip()
    email = payload.email.strip().lower()

    if not USERNAME_RE.match(username):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Callsign must be 3-30 alphanumeric or underscore characters.",
        )
    if not EMAIL_RE.match(email):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid email format.",
        )
    if len(payload.password.encode("utf-8")) > 72:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Password must be at most 72 bytes.",
        )

    existing = (
        db.query(User)
        .filter((User.username == username) | (User.email == email))
        .first()
    )
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Callsign or email is already registered.",
        )

    team_id: Optional[int] = None
    if config.user_mode == "teams":
        if payload.invite_code and payload.invite_code.strip():
            team = db.query(Team).filter(Team.invite_code == payload.invite_code.strip()).first()
            if not team:
                raise HTTPException(status_code=404, detail="Invalid team invite code.")
            if team.is_banned:
                raise HTTPException(status_code=403, detail="Target team is banned.")
            team_id = team.id
        elif payload.team_name and payload.team_name.strip():
            tname = payload.team_name.strip()
            if db.query(Team).filter(Team.name == tname).first():
                raise HTTPException(status_code=409, detail="Team name already exists.")
            team = Team(name=tname, invite_code=secrets.token_urlsafe(8))
            db.add(team)
            db.flush()
            team_id = team.id

    user = User(
        username=username,
        email=email,
        password_hash=hash_password(payload.password),
        role="user",
        is_verified=False,
        team_id=team_id,
    )
    db.add(user)
    db.commit()
    db.refresh(user)

    ua = request.headers.get("user-agent") or ""
    ip = get_client_ip(request)
    sig = detect_bot_or_ai_ua(ua)
    if sig:
        record_threat(
            db,
            threat_type="AI_AGENT_OR_BOT",
            title="AUTOMATED AGENT REGISTRATION",
            details=f"Automated client signature ({sig}) registered pending operator '{user.username}'.",
            user=user,
            ip_address=ip,
            user_agent=ua,
        )

    admins = db.query(User).filter(User.role == "admin", User.is_banned.is_(False), User.is_verified.is_(True)).all()
    for adm in admins:
        create_event(
            db,
            kind="alert",
            severity="green",
            title=f"VERIFICATION REQUIRED // {user.username}",
            message=f"Operator '{user.username}' ({user.email}) registered from {ip or 'unknown'} and awaits admin portal verification.",
            target_user_id=adm.id,
        )

    csrf_token = get_or_create_csrf_token(request)
    resp = JSONResponse({
        "ok": True,
        "pending_verification": True,
        "username": user.username,
        "message": "Registration submitted! An admin must verify your account in the Admin Portal before you can log in.",
    })
    clear_session_cookie(resp)
    attach_csrf_cookie(resp, csrf_token)
    return resp


@router.post("/api/auth/logout")
async def api_logout(
    request: Request,
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    token = request.cookies.get(settings.COOKIE_NAME)
    if token:
        payload_data = decode_access_token(token)
        if payload_data and payload_data.get("jti"):
            deactivate_session(db, str(payload_data["jti"]))
    resp = JSONResponse({"ok": True, "redirect": "/"})
    clear_session_cookie(resp)
    return resp


@router.get("/profile", response_class=HTMLResponse)
def profile_page(
    request: Request,
    user: User = Depends(require_user_page),
    db: Session = Depends(get_db),
    config: CTFConfig = Depends(get_ctf_config),
):
    score = get_entity_score(db, user, config, lifetime=True)
    season_score = get_entity_score(db, user, config, lifetime=False)
    season_number, _, _ = ensure_active_season(db, config)
    board = get_scoreboard_data(db, config)
    entity_id = user.team_id if config.user_mode == "teams" else user.id
    my_rank = next((row["rank"] for row in board if row["id"] == entity_id), None)

    if config.user_mode == "teams" and user.team_id:
        solves = (
            db.query(Solve)
            .filter(Solve.team_id == user.team_id)
            .order_by(Solve.solved_at.desc())
            .all()
        )
    else:
        solves = (
            db.query(Solve)
            .filter(Solve.user_id == user.id)
            .order_by(Solve.solved_at.desc())
            .all()
        )

    csrf_token = get_or_create_csrf_token(request)
    response = templates.TemplateResponse(
        request=request,
        name="profile.html",
        context={
            "title": f"Profile // {user.username}",
            "current_user": user,
            "config": config,
            "score": score,
            "season_score": season_score,
            "season_number": season_number,
            "rank": my_rank,
            "solves": solves,
            "csrf_token": csrf_token,
        },
    )
    attach_csrf_cookie(response, csrf_token)
    return response


@router.post("/api/profile/team")
async def api_manage_team(
    payload: TeamActionPayload,
    user: User = Depends(require_user_api),
    db: Session = Depends(get_db),
    config: CTFConfig = Depends(get_ctf_config),
    _: None = Depends(enforce_csrf),
):
    if config.user_mode != "teams":
        raise HTTPException(status_code=400, detail="Platform is currently in individual user mode.")

    if user.team_id:
        raise HTTPException(status_code=400, detail="You already belong to a team.")

    if payload.action == "create":
        tname = (payload.team_name or "").strip()
        if len(tname) < 2 or len(tname) > 50:
            raise HTTPException(status_code=400, detail="Team name must be 2-50 characters.")
        if db.query(Team).filter(Team.name == tname).first():
            raise HTTPException(status_code=409, detail="Team name already taken.")
        team = Team(name=tname, invite_code=secrets.token_urlsafe(8))
        db.add(team)
        db.flush()
        user.team_id = team.id
        db.commit()
        return {"ok": True, "team_name": team.name, "invite_code": team.invite_code}

    if payload.action == "join":
        code = (payload.invite_code or "").strip()
        team = db.query(Team).filter(Team.invite_code == code).first()
        if not team:
            raise HTTPException(status_code=404, detail="Invalid invite code.")
        if team.is_banned:
            raise HTTPException(status_code=403, detail="This team is banned.")
        user.team_id = team.id
        db.commit()
        return {"ok": True, "team_name": team.name}

    raise HTTPException(status_code=400, detail="Invalid team action.")


@router.post("/api/profile/media")
async def api_upload_profile_media(
    kind: str = Form(...),
    file: UploadFile = File(...),
    user: User = Depends(require_user_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    if kind not in ("avatar", "banner"):
        raise HTTPException(status_code=400, detail="Media kind must be 'avatar' or 'banner'.")

    new_url = await save_user_media(file, kind)
    if kind == "avatar":
        delete_user_media(user.avatar_url)
        user.avatar_url = new_url
    else:
        delete_user_media(user.banner_url)
        user.banner_url = new_url

    db.commit()
    return {"ok": True, "kind": kind, "url": new_url}


@router.delete("/api/profile/media/{kind}")
async def api_delete_profile_media(
    kind: str,
    user: User = Depends(require_user_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    if kind not in ("avatar", "banner"):
        raise HTTPException(status_code=400, detail="Media kind must be 'avatar' or 'banner'.")

    if kind == "avatar":
        delete_user_media(user.avatar_url)
        user.avatar_url = None
    else:
        delete_user_media(user.banner_url)
        user.banner_url = None

    db.commit()
    return {"ok": True, "kind": kind}


class SuspensionAppealPayload(BaseModel):
    username: str = Field(..., min_length=1, max_length=120)
    password: str = Field(..., min_length=1, max_length=72)
    message: str = Field(..., min_length=5, max_length=2000)


@router.post("/api/auth/suspension-appeal")
@limiter.limit(settings.RATELIMIT_LOGIN)
async def api_submit_suspension_appeal(
    request: Request,
    payload: SuspensionAppealPayload,
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    identifier = payload.username.strip()
    user = (
        db.query(User)
        .filter((User.username == identifier) | (User.email == identifier.lower()))
        .first()
    )
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid credentials.")
    if not user.is_banned:
        raise HTTPException(status_code=400, detail="This account is not suspended.")

    existing = (
        db.query(SuspensionAppeal)
        .filter(SuspensionAppeal.user_id == user.id, SuspensionAppeal.status == "pending")
        .first()
    )
    if existing:
        raise HTTPException(
            status_code=409,
            detail="You already have a pending appeal awaiting admin review.",
        )

    appeal = SuspensionAppeal(
        user_id=user.id,
        username=user.username,
        email=user.email,
        message=payload.message.strip(),
        status="pending",
    )
    db.add(appeal)

    # Notify Admins ONLY
    admins = db.query(User).filter(User.role == "admin", User.is_banned.is_(False)).all()
    for adm in admins:
        create_event(
            db,
            kind="alert",
            severity="red",
            title=f"SUSPENSION APPEAL // {user.username}",
            message=f"{user.username} ({user.email}) submitted an appeal: {appeal.message[:300]}",
            target_user_id=adm.id,
        )

    db.commit()
    return {"ok": True, "message": "Your appeal has been sent to Team BlackHatters admins."}
