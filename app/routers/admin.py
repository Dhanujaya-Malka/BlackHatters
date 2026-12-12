import csv
import io
import json
from datetime import datetime, timedelta
from typing import List, Optional

from fastapi import APIRouter, Body, Depends, File, Form, HTTPException, Request, UploadFile, status
from fastapi.responses import FileResponse, HTMLResponse, StreamingResponse
from fastapi.templating import Jinja2Templates
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.dependencies import get_ctf_config, require_admin_api, require_admin_page
from app.models import (
    CTFConfig,
    Challenge,
    ChallengeFile,
    ChallengeSubmission,
    ChallengeSubmissionFile,
    EventRegistration,
    Hint,
    LoginLog,
    Notification,
    NotificationRead,
    Solve,
    Submission,
    SuspensionAppeal,
    Team,
    ThreatEvent,
    UpcomingEvent,
    User,
    UserChallengeExtension,
    UserSession,
    utcnow,
)
from app.services.email_service import format_suspension_message, send_suspension_email
from app.services.events_service import (
    delete_event_poster,
    ensure_default_events,
    normalize_countdown_iso,
    save_event_poster,
)
from app.services.file_service import delete_stored_file, safe_resolve_upload_path, validate_and_save_upload
from app.services.flag_checker import validate_regex_pattern, verify_flag
from app.services.notifications_service import create_event
from app.services.scoring import get_scoreboard_data, sync_challenge_points
from app.services.security import (
    attach_csrf_cookie,
    enforce_csrf,
    get_or_create_csrf_token,
    hash_password,
    sanitize_csv_cell,
)

router = APIRouter()
templates = Jinja2Templates(directory="app/templates")


class InlineHintPayload(BaseModel):
    content: str = Field(..., min_length=1, max_length=2000)
    cost: int = Field(default=10, ge=0, le=10000)


class ChallengePayload(BaseModel):
    title: str = Field(..., min_length=1, max_length=150)
    category: str = Field(..., min_length=1, max_length=50)
    description: str = Field(..., min_length=1, max_length=10000)
    points: int = Field(default=100, ge=0, le=100000)
    is_dynamic: bool = False
    initial_points: int = Field(default=500, ge=0, le=100000)
    min_points: int = Field(default=100, ge=0, le=100000)
    decay: int = Field(default=10, ge=1, le=10000)
    flag: str = Field(..., min_length=1, max_length=255)
    flag_type: str = Field(default="static")  # static, case_insensitive, regex
    is_hidden: bool = False
    ai_hint_enabled: bool = True
    expires_at: Optional[str] = None
    hints: Optional[List[InlineHintPayload]] = None


class HintPayload(BaseModel):
    content: str = Field(..., min_length=1, max_length=2000)
    cost: int = Field(default=0, ge=0, le=10000)
    order: int = Field(default=1, ge=1, le=100)


class ResetPasswordPayload(BaseModel):
    new_password: str = Field(..., min_length=6, max_length=72)


class ConfigUpdatePayload(BaseModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=100)
    user_mode: Optional[str] = None
    is_paused: Optional[bool] = None
    is_frozen: Optional[bool] = None
    start_time: Optional[str] = None  # ISO format or "" to clear
    end_time: Optional[str] = None
    ai_hints_enabled: Optional[bool] = None
    ai_hint_cost: Optional[int] = Field(default=None, ge=0, le=1000)
    ai_hint_limit_per_user: Optional[int] = Field(default=None, ge=1, le=100)
    ctf_rules: Optional[str] = Field(default=None, max_length=8000)
    require_kali_for_challenges: Optional[bool] = None


class BroadcastPayload(BaseModel):
    kind: str = Field(default="notification")  # "alert" | "notification"
    severity: str = Field(default="white")  # "white" | "green" | "red"
    title: str = Field(..., min_length=1, max_length=150)
    message: str = Field(..., min_length=1, max_length=2000)
    target_user_id: Optional[int] = None


def _validate_challenge_fields(payload: ChallengePayload) -> None:
    if payload.flag_type not in ("static", "case_insensitive", "regex"):
        raise HTTPException(status_code=400, detail="Invalid flag_type.")
    if payload.flag_type == "regex":
        err = validate_regex_pattern(payload.flag.strip())
        if err:
            raise HTTPException(status_code=400, detail=err)
    if payload.is_dynamic and payload.min_points > payload.initial_points:
        raise HTTPException(
            status_code=400,
            detail="Minimum dynamic points cannot exceed initial points.",
        )


def _parse_iso_dt(val: Optional[str]) -> Optional[datetime]:
    if not val or not val.strip():
        return None
    cleaned = val.strip().replace("Z", "")
    try:
        return datetime.fromisoformat(cleaned)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=f"Invalid datetime format: {val}") from exc


class ChallengeBulkActionPayload(BaseModel):
    ids: List[int] = Field(..., min_length=1)
    action: str = Field(...)  # hide | unhide | delete


class ChallengeBulkExpiryPayload(BaseModel):
    ids: List[int] = Field(..., min_length=1)
    mode: str = Field(...)  # shift | set | clear
    days: int = Field(default=0, ge=-3650, le=3650)
    expires_at: Optional[str] = None


def _build_admin_state(db: Session, config: CTFConfig, admin: User) -> dict:
    """Build complete live admin snapshot for the Admin Command Center UI."""
    now = utcnow()
    challenges = db.query(Challenge).order_by(Challenge.id.desc()).all()
    users = db.query(User).order_by(User.id.asc()).all()
    teams = db.query(Team).order_by(Team.id.asc()).all()
    submissions = db.query(Submission).order_by(Submission.submitted_at.desc()).limit(150).all()
    live_board = get_scoreboard_data(db, config, include_frozen_live=True)
    notifications_list = db.query(Notification).order_by(Notification.created_at.desc()).limit(100).all()
    login_logs = db.query(LoginLog).order_by(LoginLog.created_at.desc()).limit(150).all()
    threats_list = db.query(ThreatEvent).order_by(ThreatEvent.created_at.desc()).limit(100).all()
    upcoming_events = ensure_default_events(db)
    pending_appeals = (
        db.query(SuspensionAppeal)
        .filter(SuspensionAppeal.status == "pending")
        .order_by(SuspensionAppeal.created_at.desc())
        .all()
    )
    raw_chal_subs = (
        db.query(ChallengeSubmission)
        .order_by(ChallengeSubmission.created_at.desc())
        .limit(100)
        .all()
    )

    last_login_map = {}
    for lg in login_logs:
        if lg.user_id and lg.success and lg.user_id not in last_login_map:
            last_login_map[lg.user_id] = lg

    ext_rows = db.query(UserChallengeExtension).filter(UserChallengeExtension.extended_until > now).all()
    ext_count_map = {}
    for er in ext_rows:
        ext_count_map[er.user_id] = ext_count_map.get(er.user_id, 0) + 1

    team_name_map = {t.id: t.name for t in teams}
    user_name_map = {u.id: u.username for u in users}
    chal_title_map = {c.id: c.title for c in challenges}

    solve_counts = {}
    for sl in db.query(Solve.challenge_id).all():
        solve_counts[sl[0]] = solve_counts.get(sl[0], 0) + 1

    chal_items = []
    for c in challenges:
        chal_items.append({
            "id": c.id,
            "t": c.title,
            "c": c.category,
            "p": c.points,
            "dyn": bool(c.is_dynamic),
            "init": c.initial_points,
            "minp": c.min_points,
            "dec": c.decay,
            "m": c.flag_type,
            "ex": c.expires_at.strftime("%Y-%m-%d %H:%M") if c.expires_at else "Never",
            "ex_iso": c.expires_at.strftime("%Y-%m-%dT%H:%M") if c.expires_at else "",
            "is_exp": bool(c.expires_at and c.expires_at <= now),
            "hid": 1 if c.is_hidden else 0,
            "ai": 1 if c.ai_hint_enabled else 0,
            "solves": solve_counts.get(c.id, 0),
            "h": [{"id": h.id, "content": h.content, "cost": h.cost, "order": h.order} for h in c.hints],
            "f": [{"id": cf.id, "name": cf.original_filename, "size": cf.file_size} for cf in c.files],
        })

    pending_subs = []
    reviewed_subs = []
    for cs in raw_chal_subs:
        try:
            parsed_hints = json.loads(cs.hints_json or "[]")
            if not isinstance(parsed_hints, list):
                parsed_hints = []
        except ValueError:
            parsed_hints = []
        item = {
            "id": cs.id,
            "author": cs.user.username if cs.user else f"User #{cs.user_id}",
            "mode": cs.mode,
            "title": cs.title,
            "category": cs.category,
            "points": cs.points,
            "description": cs.description,
            "connection_info": cs.connection_info,
            "flag": cs.flag,
            "flag_type": cs.flag_type,
            "hints": parsed_hints,
            "files": [{"id": f.id, "name": f.original_filename, "size": f.file_size} for f in cs.files],
            "status": cs.status,
            "admin_feedback": cs.admin_feedback or "",
            "created_at": cs.created_at.strftime("%Y-%m-%d %H:%M UTC"),
        }
        if cs.status == "pending":
            pending_subs.append(item)
        else:
            reviewed_subs.append(item)

    ev_regs_all = db.query(EventRegistration).order_by(EventRegistration.id.asc()).all()
    ev_reg_count = {}
    for er in ev_regs_all:
        ev_reg_count[er.event_id] = ev_reg_count.get(er.event_id, 0) + 1

    ev_items = []
    for ev in upcoming_events:
        try:
            slots = json.loads(ev.team_slots_json or "[]")
            if not isinstance(slots, list):
                slots = []
        except ValueError:
            slots = []
        ev_items.append({
            "id": ev.id,
            "t": ev.title,
            "desc": ev.description,
            "badge": ev.badge_text,
            "type": "own" if ev.is_hosted else "ext",
            "is_hosted": bool(ev.is_hosted),
            "d": ev.event_date_label,
            "iso": normalize_countdown_iso(ev.countdown_iso),
            "s": ev.filled_spots,
            "cap": ev.total_spots,
            "slots": [str(x) for x in slots],
            "img": ev.image_url or "",
            "reg": bool(ev.allow_registration),
            "fee": int(getattr(ev, "entry_fee_lkr", 0) or 0),
            "minp": int(getattr(ev, "min_players", 0) or 0),
            "note": getattr(ev, "registration_note", None) or "",
            "reg_count": ev_reg_count.get(ev.id, 0),
        })

    us_items = []
    pending_users = []
    for u in users:
        lg = last_login_map.get(u.id)
        ll_str = f"{lg.created_at.strftime('%m-%d %H:%M')} // {lg.ip_address or '—'}" if lg else "Never"
        grace_on = bool(getattr(u, "grace_until", None) and u.grace_until > now)
        row = {
            "id": u.id,
            "n": u.username,
            "e": u.email,
            "r": u.role,
            "tm": team_name_map.get(u.team_id, "") if u.team_id else "",
            "ll": ll_str,
            "v": 1 if u.is_verified else 0,
            "sus": 1 if u.is_banned else 0,
            "sus_reason": u.suspension_reason or "",
            "sus_until": u.suspended_until.strftime("%Y-%m-%d %H:%M") if u.suspended_until else "",
            "ext": ext_count_map.get(u.id, 0),
            "grace": grace_on,
            "pw_reset": bool(getattr(u, "must_change_password", False)),
            "created": u.created_at.strftime("%Y-%m-%d %H:%M"),
        }
        us_items.append(row)
        if not u.is_verified:
            pending_users.append(row)

    appeal_items = [
        {
            "id": ap.id,
            "user_id": ap.user_id,
            "username": user_name_map.get(ap.user_id, f"User #{ap.user_id}"),
            "message": ap.message,
            "created_at": ap.created_at.strftime("%m-%d %H:%M"),
        }
        for ap in pending_appeals
    ]

    team_items = [
        {
            "id": t.id,
            "name": t.name,
            "members_count": len(t.members),
            "is_banned": bool(t.is_banned),
            "created": t.created_at.strftime("%Y-%m-%d"),
        }
        for t in teams
    ]

    sub_items = [
        {
            "id": s.id,
            "t": s.submitted_at.strftime("%Y-%m-%d %H:%M:%S"),
            "u": user_name_map.get(s.user_id, f"User #{s.user_id}"),
            "c": chal_title_map.get(s.challenge_id, f"Challenge #{s.challenge_id}"),
            "f": s.submitted_flag,
            "r": 1 if s.is_correct else 0,
            "ip": s.ip_address or "—",
        }
        for s in submissions
    ]

    al_items = [
        {
            "id": n.id,
            "ty": n.kind,
            "sev": n.severity,
            "t": n.title,
            "m": n.message,
            "to": user_name_map.get(n.target_user_id, "") if n.target_user_id else "All",
            "w": n.created_at.strftime("%m-%d %H:%M"),
        }
        for n in notifications_list
    ]

    login_items = [
        {
            "id": lg.id,
            "w": lg.created_at.strftime("%Y-%m-%d %H:%M:%S"),
            "u": lg.identifier,
            "ok": bool(lg.success),
            "ip": lg.ip_address or "—",
            "ua": (lg.user_agent or "—")[:90],
        }
        for lg in login_logs
    ]

    threat_items = [
        {
            "id": th.id,
            "type": th.threat_type,
            "sev": th.severity,
            "title": th.title,
            "details": th.details,
            "u": user_name_map.get(th.user_id, "Guest") if th.user_id else "Guest",
            "ip": th.ip_address or "—",
            "resolved": bool(th.is_resolved),
            "w": th.created_at.strftime("%m-%d %H:%M"),
        }
        for th in threats_list
    ]

    ctf_state = "live"
    if config.end_time and now > config.end_time:
        ctf_state = "ended"
    elif config.start_time and now < config.start_time:
        ctf_state = "not_started"

    return {
        "admin": {"id": admin.id, "username": admin.username},
        "max_upload_mb": settings.MAX_UPLOAD_SIZE_MB,
        "ctf": {
            "state": ctf_state,
            "pause": bool(config.is_paused),
            "freeze": bool(config.is_frozen),
            "ai": bool(config.ai_hints_enabled),
            "kali": bool(getattr(config, "require_kali_for_challenges", True)),
            "title": config.title,
            "mode": config.user_mode,
            "start": config.start_time.isoformat() if config.start_time else "",
            "end": config.end_time.isoformat() if config.end_time else "",
            "limit": config.ai_hint_limit_per_user,
            "aicost": config.ai_hint_cost,
            "rules": config.ctf_rules or "",
        },
        "ch": chal_items,
        "sc_pending": pending_subs,
        "sc_reviewed": reviewed_subs,
        "ev": ev_items,
        "us": us_items,
        "pending_users": pending_users,
        "appeals": appeal_items,
        "teams": team_items,
        "board": [
            {
                "rank": r.get("rank"),
                "name": r.get("name"),
                "score": r.get("score"),
                "solves_count": r.get("solves_count"),
            }
            for r in live_board[:25]
        ],
        "sl": sub_items,
        "al": al_items,
        "logins": login_items,
        "threats": threat_items,
        "stats": {
            "ch_total": len(chal_items),
            "ch_hidden": sum(1 for c in chal_items if c["hid"]),
            "us_total": len(us_items),
            "us_pending": len(pending_users),
            "us_suspended": sum(1 for u in us_items if u["sus"]),
            "appeals_pending": len(appeal_items),
            "sc_pending": len(pending_subs),
            "sl_wrong": sum(1 for s in sub_items if not s["r"]),
            "threats_open": sum(1 for th in threat_items if not th["resolved"]),
        },
    }


@router.get("/admin", response_class=HTMLResponse)
def admin_dashboard_page(
    request: Request,
    admin: User = Depends(require_admin_page),
    db: Session = Depends(get_db),
    config: CTFConfig = Depends(get_ctf_config),
):
    state = _build_admin_state(db, config, admin)
    initial_state_json = json.dumps(state, default=str).replace("</", "<\\/")
    csrf_token = get_or_create_csrf_token(request)
    response = templates.TemplateResponse(
        request=request,
        name="admin.html",
        context={
            "title": "Admin Command Center",
            "current_user": admin,
            "config": config,
            "initial_state_json": initial_state_json,
            "pending_users_count": state["stats"]["us_pending"],
            "max_upload_mb": settings.MAX_UPLOAD_SIZE_MB,
            "csrf_token": csrf_token,
        },
    )
    attach_csrf_cookie(response, csrf_token)
    return response


@router.get("/api/admin/state")
def api_admin_state(
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    config: CTFConfig = Depends(get_ctf_config),
):
    return _build_admin_state(db, config, admin)


@router.post("/api/admin/challenges/bulk-action")
async def api_admin_challenges_bulk_action(
    payload: ChallengeBulkActionPayload,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    if payload.action not in ("hide", "unhide", "delete"):
        raise HTTPException(status_code=400, detail="action must be hide, unhide, or delete.")
    items = db.query(Challenge).filter(Challenge.id.in_(payload.ids)).all()
    if payload.action == "delete":
        for ch in items:
            for cf in ch.files:
                delete_stored_file(cf.filename)
            db.delete(ch)
    else:
        hid = payload.action == "hide"
        for ch in items:
            ch.is_hidden = hid
    db.commit()
    return {"ok": True, "affected": len(items), "action": payload.action}


@router.post("/api/admin/challenges/bulk-expiry")
async def api_admin_challenges_bulk_expiry(
    payload: ChallengeBulkExpiryPayload,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    """Shift (+/- days), set an exact datetime, or clear expiry for selected challenges."""
    if payload.mode not in ("shift", "set", "clear"):
        raise HTTPException(status_code=400, detail="mode must be shift, set, or clear.")

    items = db.query(Challenge).filter(Challenge.id.in_(payload.ids)).all()
    now = utcnow()

    if payload.mode == "clear":
        for ch in items:
            ch.expires_at = None
    elif payload.mode == "set":
        target_dt = _parse_iso_dt(payload.expires_at)
        if not target_dt:
            raise HTTPException(status_code=400, detail="A valid expires_at date/time is required.")
        for ch in items:
            ch.expires_at = target_dt
    elif payload.mode == "shift":
        if payload.days == 0:
            raise HTTPException(status_code=400, detail="days must be non-zero when shifting expiry.")
        delta = timedelta(days=payload.days)
        for ch in items:
            base = ch.expires_at or now
            ch.expires_at = base + delta

    db.commit()
    return {"ok": True, "affected": len(items), "mode": payload.mode, "days": payload.days}


@router.get("/api/admin/challenges/{challenge_id}")
def api_admin_get_challenge(
    challenge_id: int,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
):
    ch = db.query(Challenge).filter(Challenge.id == challenge_id).first()
    if not ch:
        raise HTTPException(status_code=404, detail="Challenge not found.")
    return {
        "id": ch.id,
        "title": ch.title,
        "category": ch.category,
        "description": ch.description,
        "points": ch.points,
        "is_dynamic": ch.is_dynamic,
        "initial_points": ch.initial_points,
        "min_points": ch.min_points,
        "decay": ch.decay,
        "flag": ch.flag,
        "flag_type": ch.flag_type,
        "is_hidden": ch.is_hidden,
        "ai_hint_enabled": ch.ai_hint_enabled,
        "expires_at": (ch.expires_at.isoformat() + "Z") if ch.expires_at else "",
        "files": [
            {"id": f.id, "name": f.original_filename, "size": f.file_size}
            for f in ch.files
        ],
        "hints": [
            {"id": h.id, "content": h.content, "cost": h.cost, "order": h.order}
            for h in ch.hints
        ],
    }


@router.post("/api/admin/challenges")
async def api_admin_create_challenge(
    payload: ChallengePayload,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    _validate_challenge_fields(payload)
    ch = Challenge(
        title=payload.title.strip(),
        category=payload.category.strip(),
        description=payload.description.strip(),
        points=payload.initial_points if payload.is_dynamic else payload.points,
        is_dynamic=payload.is_dynamic,
        initial_points=payload.initial_points,
        min_points=payload.min_points,
        decay=payload.decay,
        flag=payload.flag.strip(),
        flag_type=payload.flag_type,
        is_hidden=payload.is_hidden,
        ai_hint_enabled=payload.ai_hint_enabled,
        expires_at=_parse_iso_dt(payload.expires_at) or (utcnow() + timedelta(days=15)),
    )
    db.add(ch)
    db.commit()
    db.refresh(ch)
    if payload.hints:
        for idx, h in enumerate(payload.hints, start=1):
            db.add(Hint(challenge_id=ch.id, content=h.content.strip(), cost=h.cost, order=idx))
        db.commit()
    return {"ok": True, "id": ch.id, "title": ch.title}


@router.put("/api/admin/challenges/{challenge_id}")
async def api_admin_update_challenge(
    challenge_id: int,
    payload: ChallengePayload,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    _validate_challenge_fields(payload)
    ch = db.query(Challenge).filter(Challenge.id == challenge_id).first()
    if not ch:
        raise HTTPException(status_code=404, detail="Challenge not found.")

    ch.title = payload.title.strip()
    ch.category = payload.category.strip()
    ch.description = payload.description.strip()
    ch.is_dynamic = payload.is_dynamic
    ch.initial_points = payload.initial_points
    ch.min_points = payload.min_points
    ch.decay = payload.decay
    ch.points = payload.points
    ch.flag = payload.flag.strip()
    ch.flag_type = payload.flag_type
    ch.is_hidden = payload.is_hidden
    ch.ai_hint_enabled = payload.ai_hint_enabled
    ch.expires_at = _parse_iso_dt(payload.expires_at)

    if ch.is_dynamic:
        sync_challenge_points(db, ch)
    else:
        db.query(Solve).filter(Solve.challenge_id == ch.id).update({"points": ch.points})

    if payload.hints:
        start_order = len(ch.hints) + 1
        for offset, h in enumerate(payload.hints):
            db.add(Hint(challenge_id=ch.id, content=h.content.strip(), cost=h.cost, order=start_order + offset))

    db.commit()
    return {"ok": True, "id": ch.id}


@router.post("/api/admin/challenges/{challenge_id}/toggle-hide")
async def api_admin_toggle_hide(
    challenge_id: int,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    ch = db.query(Challenge).filter(Challenge.id == challenge_id).first()
    if not ch:
        raise HTTPException(status_code=404, detail="Challenge not found.")
    ch.is_hidden = not ch.is_hidden
    db.commit()
    return {"ok": True, "is_hidden": ch.is_hidden}


@router.delete("/api/admin/challenges/{challenge_id}")
async def api_admin_delete_challenge(
    challenge_id: int,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    ch = db.query(Challenge).filter(Challenge.id == challenge_id).first()
    if not ch:
        raise HTTPException(status_code=404, detail="Challenge not found.")
    for cf in ch.files:
        delete_stored_file(cf.filename)
    db.delete(ch)
    db.commit()
    return {"ok": True}



@router.post("/api/admin/appeals/{appeal_id}/dismiss")
async def api_admin_dismiss_appeal(
    appeal_id: int,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    appeal = db.query(SuspensionAppeal).filter(SuspensionAppeal.id == appeal_id).first()
    if not appeal:
        raise HTTPException(status_code=404, detail="Appeal not found.")
    appeal.status = "dismissed"
    appeal.reviewed_at = utcnow()
    db.commit()
    return {"ok": True}


@router.post("/api/admin/challenges/{challenge_id}/files")
async def api_admin_upload_file(
    challenge_id: int,
    file: UploadFile = File(...),
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    ch = db.query(Challenge).filter(Challenge.id == challenge_id).first()
    if not ch:
        raise HTTPException(status_code=404, detail="Challenge not found.")

    stored_name, orig_name, size_bytes = await validate_and_save_upload(file)
    cf = ChallengeFile(
        challenge_id=ch.id,
        filename=stored_name,
        original_filename=orig_name,
        file_size=size_bytes,
    )
    db.add(cf)
    db.commit()
    db.refresh(cf)
    return {"ok": True, "id": cf.id, "name": cf.original_filename, "size": cf.file_size}


@router.delete("/api/admin/files/{file_id}")
async def api_admin_delete_file(
    file_id: int,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    cf = db.query(ChallengeFile).filter(ChallengeFile.id == file_id).first()
    if not cf:
        raise HTTPException(status_code=404, detail="File not found.")
    delete_stored_file(cf.filename)
    db.delete(cf)
    db.commit()
    return {"ok": True}



@router.post("/api/admin/appeals/{appeal_id}/dismiss")
async def api_admin_dismiss_appeal(
    appeal_id: int,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    appeal = db.query(SuspensionAppeal).filter(SuspensionAppeal.id == appeal_id).first()
    if not appeal:
        raise HTTPException(status_code=404, detail="Appeal not found.")
    appeal.status = "dismissed"
    appeal.reviewed_at = utcnow()
    db.commit()
    return {"ok": True}


@router.post("/api/admin/challenges/{challenge_id}/hints")
async def api_admin_add_hint(
    challenge_id: int,
    payload: HintPayload,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    ch = db.query(Challenge).filter(Challenge.id == challenge_id).first()
    if not ch:
        raise HTTPException(status_code=404, detail="Challenge not found.")

    hint = Hint(
        challenge_id=ch.id,
        content=payload.content.strip(),
        cost=payload.cost,
        order=payload.order,
    )
    db.add(hint)
    db.commit()
    db.refresh(hint)
    return {"ok": True, "id": hint.id}


@router.delete("/api/admin/hints/{hint_id}")
async def api_admin_delete_hint(
    hint_id: int,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    hint = db.query(Hint).filter(Hint.id == hint_id).first()
    if not hint:
        raise HTTPException(status_code=404, detail="Hint not found.")
    db.delete(hint)
    db.commit()
    return {"ok": True}



@router.post("/api/admin/appeals/{appeal_id}/dismiss")
async def api_admin_dismiss_appeal(
    appeal_id: int,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    appeal = db.query(SuspensionAppeal).filter(SuspensionAppeal.id == appeal_id).first()
    if not appeal:
        raise HTTPException(status_code=404, detail="Appeal not found.")
    appeal.status = "dismissed"
    appeal.reviewed_at = utcnow()
    db.commit()
    return {"ok": True}


class SuspendPayload(BaseModel):
    days: int = Field(default=5, ge=0, le=365)
    reason: str = Field(default="", max_length=2000)


@router.post("/api/admin/users/{user_id}/toggle-ban")
async def api_admin_toggle_ban_user(
    user_id: int,
    payload: Optional[SuspendPayload] = Body(default=None),
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    if user_id == admin.id:
        raise HTTPException(status_code=400, detail="Cannot ban your own admin account.")
    u = db.query(User).filter(User.id == user_id).first()
    if not u:
        raise HTTPException(status_code=404, detail="User not found.")

    u.is_banned = not u.is_banned
    email_sent = False
    if u.is_banned:
        days = payload.days if payload is not None else 5
        reason = (payload.reason if payload is not None else "").strip() or "Violation of platform fair-play rules."
        u.suspension_days = days if days > 0 else None
        u.suspended_until = (utcnow() + timedelta(days=days)) if days > 0 else None
        u.suspension_reason = reason
        db.query(UserSession).filter(UserSession.user_id == u.id).update({"is_active": False})

        notice = format_suspension_message(u.username, u.suspension_days, u.suspended_until, reason)
        create_event(
            db,
            kind="alert",
            severity="red",
            title="Account Suspended",
            message=notice,
            target_user_id=u.id,
        )
        email_sent = send_suspension_email(u.email, u.username, notice)
    else:
        u.suspended_until = None
        u.suspension_reason = None
        u.suspension_days = None

    db.commit()
    return {
        "ok": True,
        "is_banned": u.is_banned,
        "email_sent": email_sent,
        "suspended_until": u.suspended_until.isoformat() + "Z" if u.suspended_until else None,
    }


@router.get("/api/admin/users")
async def api_admin_list_users(
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
):
    users = db.query(User).order_by(User.id.asc()).all()
    return {
        "users": [
            {
                "id": u.id,
                "username": u.username,
                "email": u.email,
                "role": u.role,
                "is_verified": u.is_verified,
                "is_banned": u.is_banned,
            }
            for u in users
        ]
    }


@router.post("/api/admin/users/{user_id}/verify")
async def api_admin_verify_user(
    user_id: int,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    u = db.query(User).filter(User.id == user_id).first()
    if not u:
        raise HTTPException(status_code=404, detail="User not found.")
    u.is_verified = True
    if u.grace_until is None and u.created_at and (utcnow() - u.created_at).total_seconds() < 86400 * 5:
        u.grace_until = utcnow() + timedelta(days=5)
    db.commit()
    return {"ok": True, "is_verified": u.is_verified}


class ExtendExpiredPayload(BaseModel):
    user_ids: List[int] = Field(..., min_length=1)
    days: int = Field(..., ge=1, le=365)


@router.post("/api/admin/users/extend-expired")
async def api_admin_extend_expired_for_users(
    payload: ExtendExpiredPayload,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    """Extend all currently expired challenges by N days for the selected users."""
    now = utcnow()
    expired_chals = (
        db.query(Challenge)
        .filter(Challenge.expires_at.isnot(None), Challenge.expires_at <= now)
        .all()
    )
    if not expired_chals:
        return {"ok": True, "users_updated": 0, "challenges_extended": 0, "days": payload.days}

    valid_users = db.query(User).filter(User.id.in_(payload.user_ids)).all()
    target_until = now + timedelta(days=payload.days)
    for u in valid_users:
        for ch in expired_chals:
            ext = (
                db.query(UserChallengeExtension)
                .filter(UserChallengeExtension.user_id == u.id, UserChallengeExtension.challenge_id == ch.id)
                .first()
            )
            if ext:
                ext.extended_until = target_until
            else:
                db.add(UserChallengeExtension(user_id=u.id, challenge_id=ch.id, extended_until=target_until))
        create_event(
            db,
            kind="notification",
            severity="green",
            title="Expired Challenges Extended",
            message=f"An admin granted you +{payload.days} day(s) access on {len(expired_chals)} expired challenge(s).",
            target_user_id=u.id,
        )
    db.commit()
    return {
        "ok": True,
        "users_updated": len(valid_users),
        "challenges_extended": len(expired_chals),
        "days": payload.days,
    }


class ResetExtensionsPayload(BaseModel):
    user_ids: List[int] = Field(..., min_length=1)


@router.post("/api/admin/users/reset-extensions")
async def api_admin_reset_extensions_for_users(
    payload: ResetExtensionsPayload,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    """Remove all per-user challenge extensions for the selected users."""
    valid_users = db.query(User).filter(User.id.in_(payload.user_ids)).all()
    valid_ids = [u.id for u in valid_users]
    if not valid_ids:
        return {"ok": True, "users_reset": 0, "extensions_removed": 0}

    removed = (
        db.query(UserChallengeExtension)
        .filter(UserChallengeExtension.user_id.in_(valid_ids))
        .delete(synchronize_session=False)
    )
    db.commit()
    return {
        "ok": True,
        "users_reset": len(valid_ids),
        "extensions_removed": int(removed or 0),
    }


@router.post("/api/admin/users/{user_id}/unverify")
async def api_admin_unverify_user(
    user_id: int,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    if user_id == admin.id:
        raise HTTPException(status_code=400, detail="Cannot unverify your own admin account.")
    u = db.query(User).filter(User.id == user_id).first()
    if not u:
        raise HTTPException(status_code=404, detail="User not found.")
    u.is_verified = False
    db.query(UserSession).filter(UserSession.user_id == u.id).update({"is_active": False})
    db.commit()
    return {"ok": True, "is_verified": u.is_verified}


@router.delete("/api/admin/users/{user_id}")
async def api_admin_delete_user(
    user_id: int,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    if user_id == admin.id:
        raise HTTPException(status_code=400, detail="Cannot delete your own admin account.")
    u = db.query(User).filter(User.id == user_id).first()
    if not u:
        raise HTTPException(status_code=404, detail="User not found.")
    if u.role == "admin":
        raise HTTPException(status_code=400, detail="Demote admin role before deleting this account.")

    db.query(UserSession).filter(UserSession.user_id == u.id).delete()
    db.query(NotificationRead).filter(NotificationRead.user_id == u.id).delete()
    db.query(Notification).filter(Notification.target_user_id == u.id).delete()
    db.query(ThreatEvent).filter(ThreatEvent.user_id == u.id).update({"user_id": None})
    db.delete(u)
    db.commit()
    return {"ok": True}



@router.post("/api/admin/appeals/{appeal_id}/dismiss")
async def api_admin_dismiss_appeal(
    appeal_id: int,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    appeal = db.query(SuspensionAppeal).filter(SuspensionAppeal.id == appeal_id).first()
    if not appeal:
        raise HTTPException(status_code=404, detail="Appeal not found.")
    appeal.status = "dismissed"
    appeal.reviewed_at = utcnow()
    db.commit()
    return {"ok": True}


@router.post("/api/admin/users/{user_id}/toggle-role")
async def api_admin_toggle_role(
    user_id: int,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    if user_id == admin.id:
        raise HTTPException(status_code=400, detail="Cannot demote your own account.")
    u = db.query(User).filter(User.id == user_id).first()
    if not u:
        raise HTTPException(status_code=404, detail="User not found.")
    u.role = "admin" if u.role != "admin" else "user"
    db.commit()
    return {"ok": True, "role": u.role}


@router.post("/api/admin/users/{user_id}/reset-password")
async def api_admin_reset_password(
    user_id: int,
    payload: ResetPasswordPayload,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    u = db.query(User).filter(User.id == user_id).first()
    if not u:
        raise HTTPException(status_code=404, detail="User not found.")
    if len(payload.new_password.encode("utf-8")) > 72:
        raise HTTPException(status_code=400, detail="Password must be at most 72 bytes.")
    u.password_hash = hash_password(payload.new_password)
    u.must_change_password = True
    create_event(
        db,
        kind="notification",
        severity="white",
        title="Password Reset by Admin",
        message="An administrator issued a temporary password reset for your account. Please set your own password on your Profile page.",
        target_user_id=u.id,
    )
    db.commit()
    return {"ok": True, "must_change_password": True}



@router.post("/api/admin/appeals/{appeal_id}/dismiss")
async def api_admin_dismiss_appeal(
    appeal_id: int,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    appeal = db.query(SuspensionAppeal).filter(SuspensionAppeal.id == appeal_id).first()
    if not appeal:
        raise HTTPException(status_code=404, detail="Appeal not found.")
    appeal.status = "dismissed"
    appeal.reviewed_at = utcnow()
    db.commit()
    return {"ok": True}


@router.post("/api/admin/teams/{team_id}/toggle-ban")
async def api_admin_toggle_ban_team(
    team_id: int,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    team = db.query(Team).filter(Team.id == team_id).first()
    if not team:
        raise HTTPException(status_code=404, detail="Team not found.")
    team.is_banned = not team.is_banned
    db.commit()
    return {"ok": True, "is_banned": team.is_banned}


@router.post("/api/admin/config")
async def api_admin_update_config(
    payload: ConfigUpdatePayload,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    config: CTFConfig = Depends(get_ctf_config),
    _: None = Depends(enforce_csrf),
):
    prev_paused = config.is_paused
    prev_frozen = config.is_frozen

    if payload.title is not None:
        config.title = payload.title.strip()
    if payload.user_mode is not None:
        if payload.user_mode not in ("users", "teams"):
            raise HTTPException(status_code=400, detail="user_mode must be 'users' or 'teams'.")
        config.user_mode = payload.user_mode
    if payload.is_paused is not None:
        config.is_paused = payload.is_paused
    if payload.is_frozen is not None:
        if payload.is_frozen and not config.is_frozen:
            config.frozen_at = utcnow()
        elif not payload.is_frozen:
            config.frozen_at = None
        config.is_frozen = payload.is_frozen
    if payload.start_time is not None:
        config.start_time = _parse_iso_dt(payload.start_time)
    if payload.end_time is not None:
        config.end_time = _parse_iso_dt(payload.end_time)
    if payload.ai_hints_enabled is not None:
        config.ai_hints_enabled = payload.ai_hints_enabled
    if payload.require_kali_for_challenges is not None:
        config.require_kali_for_challenges = payload.require_kali_for_challenges
    if payload.ai_hint_cost is not None:
        config.ai_hint_cost = payload.ai_hint_cost
    if payload.ai_hint_limit_per_user is not None:
        config.ai_hint_limit_per_user = payload.ai_hint_limit_per_user
    if payload.ctf_rules is not None:
        config.ctf_rules = payload.ctf_rules.strip() or None

    db.commit()

    if payload.is_paused is not None and payload.is_paused != prev_paused:
        create_event(
            db,
            kind="alert",
            severity="red" if payload.is_paused else "green",
            title="COMPETITION PAUSED" if payload.is_paused else "COMPETITION RESUMED",
            message="Flag submissions are temporarily paused by admins."
            if payload.is_paused
            else "Flag submissions are live again.",
        )

    if payload.is_frozen is not None and payload.is_frozen != prev_frozen:
        create_event(
            db,
            kind="alert",
            severity="red" if payload.is_frozen else "green",
            title="SCOREBOARD FROZEN" if payload.is_frozen else "SCOREBOARD UNFROZEN",
            message="Public rankings are locked at the freeze checkpoint."
            if payload.is_frozen
            else "Live scoreboard rankings have been unlocked.",
        )

    return {"ok": True}


@router.post("/api/admin/notifications")
async def api_admin_broadcast(
    payload: BroadcastPayload,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    if payload.kind not in ("alert", "notification"):
        raise HTTPException(status_code=400, detail="kind must be 'alert' or 'notification'.")
    if payload.severity not in ("white", "green", "red"):
        raise HTTPException(status_code=400, detail="severity must be 'white', 'green', or 'red'.")
    if payload.target_user_id is not None:
        target = db.query(User).filter(User.id == payload.target_user_id).first()
        if not target:
            raise HTTPException(status_code=404, detail="Target user not found.")

    item = create_event(
        db,
        kind=payload.kind,
        severity=payload.severity,
        title=payload.title,
        message=payload.message,
        target_user_id=payload.target_user_id,
    )
    return {"ok": True, "id": item.id}


@router.delete("/api/admin/notifications/{notif_id}")
async def api_admin_delete_notification(
    notif_id: int,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    item = db.query(Notification).filter(Notification.id == notif_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="Notification not found.")
    db.delete(item)
    db.commit()
    return {"ok": True}



@router.post("/api/admin/appeals/{appeal_id}/dismiss")
async def api_admin_dismiss_appeal(
    appeal_id: int,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    appeal = db.query(SuspensionAppeal).filter(SuspensionAppeal.id == appeal_id).first()
    if not appeal:
        raise HTTPException(status_code=404, detail="Appeal not found.")
    appeal.status = "dismissed"
    appeal.reviewed_at = utcnow()
    db.commit()
    return {"ok": True}


@router.get("/admin/export/scoreboard.csv")
def export_scoreboard_csv(
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    config: CTFConfig = Depends(get_ctf_config),
):
    """Export live scoreboard as CSV with formula-injection neutralization."""
    board = get_scoreboard_data(db, config, include_frozen_live=True)
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["Rank", "Competitor", "Mode", "Score", "Solves", "Hint_Cost", "Last_Solve_UTC"])
    for row in board:
        writer.writerow([
            sanitize_csv_cell(row["rank"]),
            sanitize_csv_cell(row["name"]),
            sanitize_csv_cell(row["type"]),
            sanitize_csv_cell(row["score"]),
            sanitize_csv_cell(row["solves_count"]),
            sanitize_csv_cell(row["hints_cost"]),
            sanitize_csv_cell(row["last_solve_iso"] or ""),
        ])

    buf.seek(0)
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv",
        headers={
            "Content-Disposition": 'attachment; filename="blackhatters_scoreboard.csv"',
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get("/admin/export/submissions.csv")
def export_submissions_csv(
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
):
    """Export recent flag submissions audit log as CSV."""
    subs = db.query(Submission).order_by(Submission.submitted_at.desc()).limit(1000).all()
    users_map = {u.id: u.username for u in db.query(User.id, User.username).all()}
    chals_map = {c.id: c.title for c in db.query(Challenge.id, Challenge.title).all()}
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["Time_UTC", "User", "Challenge", "Submitted_Flag", "Result", "IP"])
    for s in subs:
        writer.writerow([
            sanitize_csv_cell(s.submitted_at.strftime("%Y-%m-%d %H:%M:%S")),
            sanitize_csv_cell(users_map.get(s.user_id, f"User #{s.user_id}")),
            sanitize_csv_cell(chals_map.get(s.challenge_id, f"Challenge #{s.challenge_id}")),
            sanitize_csv_cell(s.submitted_flag),
            sanitize_csv_cell("CORRECT" if s.is_correct else "WRONG"),
            sanitize_csv_cell(s.ip_address or ""),
        ])
    buf.seek(0)
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv",
        headers={
            "Content-Disposition": 'attachment; filename="blackhatters_submissions.csv"',
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get("/admin/export/backup.json")
def export_json_backup(
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    config: CTFConfig = Depends(get_ctf_config),
):
    """Downloadable structured JSON snapshot of platform data (excludes password hashes)."""
    snapshot = {
        "exported_at_utc": utcnow().isoformat() + "Z",
        "config": {
            "title": config.title,
            "user_mode": config.user_mode,
            "is_paused": config.is_paused,
            "is_frozen": config.is_frozen,
            "start_time": config.start_time.isoformat() if config.start_time else None,
            "end_time": config.end_time.isoformat() if config.end_time else None,
            "ctf_rules": config.ctf_rules,
        },
        "challenges": [
            {
                "id": c.id,
                "title": c.title,
                "category": c.category,
                "points": c.points,
                "description": c.description,
                "flag": c.flag,
                "flag_type": c.flag_type,
                "is_hidden": c.is_hidden,
                "expires_at": c.expires_at.isoformat() if c.expires_at else None,
                "hints": [{"content": h.content, "cost": h.cost, "order": h.order} for h in c.hints],
                "files": [cf.original_filename for cf in c.files],
            }
            for c in db.query(Challenge).order_by(Challenge.id.asc()).all()
        ],
        "users": [
            {
                "id": u.id,
                "username": u.username,
                "email": u.email,
                "role": u.role,
                "is_verified": u.is_verified,
                "is_banned": u.is_banned,
                "team_id": u.team_id,
            }
            for u in db.query(User).order_by(User.id.asc()).all()
        ],
        "solves_count": db.query(Solve).count(),
        "submissions_count": db.query(Submission).count(),
    }
    raw = json.dumps(snapshot, indent=2)
    fname = f"blackhatters_snapshot_{utcnow().strftime('%Y%m%d_%H%M')}.json"
    return StreamingResponse(
        iter([raw]),
        media_type="application/json",
        headers={
            "Content-Disposition": f'attachment; filename="{fname}"',
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.post("/api/admin/challenges/bulk-import")
async def api_admin_bulk_import_challenges(
    file: UploadFile = File(...),
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    """Bulk-import challenges (with optional hints) from a JSON or CSV file."""
    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    if len(raw) > 5 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="Bulk import file exceeds 5 MB limit.")

    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise HTTPException(status_code=400, detail="File must be UTF-8 encoded JSON or CSV.") from exc

    fname = (file.filename or "").lower()
    rows = []
    if fname.endswith(".csv"):
        reader = csv.DictReader(io.StringIO(text))
        for r in reader:
            rows.append(r)
    else:
        try:
            parsed = json.loads(text)
        except json.JSONDecodeError as exc:
            raise HTTPException(status_code=400, detail=f"Invalid JSON: {exc.msg}") from exc
        if isinstance(parsed, dict) and isinstance(parsed.get("challenges"), list):
            rows = parsed["challenges"]
        elif isinstance(parsed, list):
            rows = parsed
        else:
            raise HTTPException(status_code=400, detail="JSON must be a list of challenges or {\"challenges\": [...]}.")

    if not rows:
        raise HTTPException(status_code=400, detail="No challenges found in file.")

    imported = 0
    errors = []
    for idx, item in enumerate(rows, start=1):
        if not isinstance(item, dict):
            errors.append(f"Row {idx}: expected object.")
            continue
        try:
            is_dyn = str(item.get("is_dynamic", False)).lower() in ("true", "1", "yes")
            is_hid = str(item.get("is_hidden", False)).lower() in ("true", "1", "yes")
            ai_en = str(item.get("ai_hint_enabled", True)).lower() not in ("false", "0", "no")
            payload = ChallengePayload(
                title=str(item.get("title", "")).strip(),
                category=str(item.get("category", "MISC")).strip() or "MISC",
                description=str(item.get("description", "")).strip(),
                points=int(item.get("points") or 100),
                is_dynamic=is_dyn,
                initial_points=int(item.get("initial_points") or 500),
                min_points=int(item.get("min_points") or 100),
                decay=int(item.get("decay") or 10),
                flag=str(item.get("flag", "")).strip(),
                flag_type=str(item.get("flag_type") or "static").strip(),
                is_hidden=is_hid,
                ai_hint_enabled=ai_en,
                expires_at=str(item.get("expires_at") or "").strip() or None,
            )
            _validate_challenge_fields(payload)
        except Exception as exc:
            errors.append(f"Row {idx}: {getattr(exc, 'detail', str(exc))}")
            continue

        ch = Challenge(
            title=payload.title,
            category=payload.category,
            description=payload.description,
            points=payload.initial_points if payload.is_dynamic else payload.points,
            is_dynamic=payload.is_dynamic,
            initial_points=payload.initial_points,
            min_points=payload.min_points,
            decay=payload.decay,
            flag=payload.flag,
            flag_type=payload.flag_type,
            is_hidden=payload.is_hidden,
            ai_hint_enabled=payload.ai_hint_enabled,
            expires_at=_parse_iso_dt(payload.expires_at) or (utcnow() + timedelta(days=15)),
        )
        db.add(ch)
        db.flush()

        raw_hints = item.get("hints")
        if isinstance(raw_hints, str) and raw_hints.strip():
            try:
                decoded = json.loads(raw_hints)
                raw_hints = decoded if isinstance(decoded, list) else [s.strip() for s in raw_hints.split("|") if s.strip()]
            except ValueError:
                raw_hints = [s.strip() for s in raw_hints.split("|") if s.strip()]

        if isinstance(raw_hints, list):
            for h_idx, h_val in enumerate(raw_hints, start=1):
                if isinstance(h_val, dict) and str(h_val.get("content", "")).strip():
                    db.add(Hint(
                        challenge_id=ch.id,
                        content=str(h_val["content"]).strip(),
                        cost=max(0, int(h_val.get("cost") or 10)),
                        order=h_idx,
                    ))
                elif isinstance(h_val, str) and h_val.strip():
                    db.add(Hint(challenge_id=ch.id, content=h_val.strip(), cost=10, order=h_idx))

        imported += 1

    db.commit()
    return {"ok": True, "imported": imported, "errors": errors[:10]}


def _parse_team_slots(raw_slots: str) -> Optional[str]:
    names = [s.strip() for s in (raw_slots or "").split(",") if s.strip()]
    return json.dumps(names) if names else None


@router.post("/api/admin/events")
async def api_admin_create_event(
    title: str = Form(...),
    description: str = Form(...),
    badge_text: str = Form("Hosted by Black Hatters"),
    is_hosted: bool = Form(True),
    event_date_label: str = Form("Dec 20, 2026 · 19:00 UTC"),
    countdown_iso: str = Form("2026-12-20T19:00:00"),
    total_spots: int = Form(60),
    filled_spots: int = Form(0),
    team_slots: str = Form(""),
    allow_registration: bool = Form(True),
    entry_fee_lkr: int = Form(0),
    min_players: int = Form(0),
    registration_note: str = Form(""),
    image: Optional[UploadFile] = File(None),
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    image_url = None
    if image and image.filename:
        image_url = await save_event_poster(image)

    ev = UpcomingEvent(
        title=title.strip()[:150],
        description=description.strip()[:4000],
        badge_text=badge_text.strip()[:100] or ("Hosted by Black Hatters" if is_hosted else "Organized by another campus"),
        is_hosted=is_hosted,
        event_date_label=event_date_label.strip()[:100],
        countdown_iso=normalize_countdown_iso(countdown_iso),
        image_url=image_url,
        total_spots=max(1, total_spots),
        filled_spots=max(0, min(filled_spots, max(1, total_spots))),
        team_slots_json=_parse_team_slots(team_slots),
        allow_registration=allow_registration,
        entry_fee_lkr=max(0, entry_fee_lkr),
        min_players=max(0, min_players),
        registration_note=registration_note.strip()[:1000] or None,
    )
    db.add(ev)
    db.commit()
    db.refresh(ev)
    return {"ok": True, "id": ev.id}


@router.put("/api/admin/events/{event_id}")
async def api_admin_update_event(
    event_id: int,
    title: str = Form(...),
    description: str = Form(...),
    badge_text: str = Form("Hosted by Black Hatters"),
    is_hosted: bool = Form(True),
    event_date_label: str = Form("Dec 20, 2026 · 19:00 UTC"),
    countdown_iso: str = Form("2026-12-20T19:00:00"),
    total_spots: int = Form(60),
    filled_spots: int = Form(0),
    team_slots: str = Form(""),
    allow_registration: bool = Form(True),
    entry_fee_lkr: int = Form(0),
    min_players: int = Form(0),
    registration_note: str = Form(""),
    remove_image: bool = Form(False),
    image: Optional[UploadFile] = File(None),
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    ev = db.query(UpcomingEvent).filter(UpcomingEvent.id == event_id).first()
    if not ev:
        raise HTTPException(status_code=404, detail="Event not found.")

    if image and image.filename:
        delete_event_poster(ev.image_url)
        ev.image_url = await save_event_poster(image)
    elif remove_image:
        delete_event_poster(ev.image_url)
        ev.image_url = None

    ev.title = title.strip()[:150]
    ev.description = description.strip()[:4000]
    ev.badge_text = badge_text.strip()[:100] or ("Hosted by Black Hatters" if is_hosted else "Organized by another campus")
    ev.is_hosted = is_hosted
    ev.event_date_label = event_date_label.strip()[:100]
    ev.countdown_iso = normalize_countdown_iso(countdown_iso)
    ev.total_spots = max(1, total_spots)
    ev.filled_spots = max(0, min(filled_spots, ev.total_spots))
    ev.team_slots_json = _parse_team_slots(team_slots)
    ev.allow_registration = allow_registration
    ev.entry_fee_lkr = max(0, entry_fee_lkr)
    ev.min_players = max(0, min_players)
    ev.registration_note = registration_note.strip()[:1000] or None
    db.commit()
    return {"ok": True, "id": ev.id}


@router.get("/api/admin/events/{event_id}/registrations")
def api_admin_event_registrations(
    event_id: int,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
):
    ev = db.query(UpcomingEvent).filter(UpcomingEvent.id == event_id).first()
    if not ev:
        raise HTTPException(status_code=404, detail="Event not found.")
    regs = (
        db.query(EventRegistration)
        .filter(EventRegistration.event_id == event_id)
        .order_by(EventRegistration.created_at.asc())
        .all()
    )
    return {
        "event_id": ev.id,
        "title": ev.title,
        "entry_fee_lkr": int(getattr(ev, "entry_fee_lkr", 0) or 0),
        "min_players": int(getattr(ev, "min_players", 0) or 0),
        "filled_spots": ev.filled_spots,
        "total_spots": ev.total_spots,
        "registrations": [
            {
                "id": r.id,
                "user_id": r.user_id,
                "username": r.user.username if r.user else f"User #{r.user_id}",
                "email": r.user.email if r.user else "",
                "created_at": r.created_at.strftime("%Y-%m-%d %H:%M UTC"),
            }
            for r in regs
        ],
    }


@router.delete("/api/admin/events/{event_id}/registrations/{reg_id}")
async def api_admin_remove_event_registration(
    event_id: int,
    reg_id: int,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    ev = db.query(UpcomingEvent).filter(UpcomingEvent.id == event_id).first()
    reg = (
        db.query(EventRegistration)
        .filter(EventRegistration.id == reg_id, EventRegistration.event_id == event_id)
        .first()
    )
    if not ev or not reg:
        raise HTTPException(status_code=404, detail="Registration not found.")
    db.delete(reg)
    ev.filled_spots = max(0, ev.filled_spots - 1)
    db.commit()
    return {"ok": True, "filled_spots": ev.filled_spots}


@router.delete("/api/admin/events/{event_id}")
async def api_admin_delete_event(
    event_id: int,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    ev = db.query(UpcomingEvent).filter(UpcomingEvent.id == event_id).first()
    if not ev:
        raise HTTPException(status_code=404, detail="Event not found.")
    delete_event_poster(ev.image_url)
    db.delete(ev)
    db.commit()
    return {"ok": True}



@router.post("/api/admin/appeals/{appeal_id}/dismiss")
async def api_admin_dismiss_appeal(
    appeal_id: int,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    appeal = db.query(SuspensionAppeal).filter(SuspensionAppeal.id == appeal_id).first()
    if not appeal:
        raise HTTPException(status_code=404, detail="Appeal not found.")
    appeal.status = "dismissed"
    appeal.reviewed_at = utcnow()
    db.commit()
    return {"ok": True}


class ReviewRejectPayload(BaseModel):
    feedback: str = Field(default="", max_length=1000)


class ReviewFlagTestPayload(BaseModel):
    flag: str = Field(..., min_length=1, max_length=255)


@router.get("/api/admin/challenge-submissions/{sub_id}/files/{file_id}/download")
def api_admin_download_submission_file(
    sub_id: int,
    file_id: int,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
):
    sf = (
        db.query(ChallengeSubmissionFile)
        .filter(ChallengeSubmissionFile.id == file_id, ChallengeSubmissionFile.submission_id == sub_id)
        .first()
    )
    if not sf:
        raise HTTPException(status_code=404, detail="File not found.")
    path = safe_resolve_upload_path(sf.filename)
    return FileResponse(path=str(path), filename=sf.original_filename, media_type="application/octet-stream")


@router.post("/api/admin/challenge-submissions/{sub_id}/test-flag")
async def api_admin_test_submission_flag(
    sub_id: int,
    payload: ReviewFlagTestPayload,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    sub = db.query(ChallengeSubmission).filter(ChallengeSubmission.id == sub_id).first()
    if not sub:
        raise HTTPException(status_code=404, detail="Submission not found.")
    matched = verify_flag(payload.flag, sub.flag, sub.flag_type)
    return {"ok": True, "matched": matched}


@router.post("/api/admin/challenge-submissions/{sub_id}/approve")
async def api_admin_approve_submission(
    sub_id: int,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    sub = db.query(ChallengeSubmission).filter(ChallengeSubmission.id == sub_id).first()
    if not sub:
        raise HTTPException(status_code=404, detail="Submission not found.")
    if sub.status != "pending":
        raise HTTPException(status_code=400, detail="Submission already reviewed.")

    desc = sub.description
    if sub.mode == "hosted" and sub.connection_info:
        desc = f"{desc}\n\nConnection: {sub.connection_info}"

    ch = Challenge(
        title=sub.title,
        category=sub.category,
        description=desc,
        points=sub.points,
        is_dynamic=False,
        flag=sub.flag,
        flag_type=sub.flag_type,
        is_hidden=False,
        ai_hint_enabled=True,
        expires_at=utcnow() + timedelta(days=15),
    )
    db.add(ch)
    db.flush()

    for sf in sub.files:
        db.add(ChallengeFile(
            challenge_id=ch.id,
            filename=sf.filename,
            original_filename=sf.original_filename,
            file_size=sf.file_size,
        ))

    if sub.hints_json:
        try:
            hints = json.loads(sub.hints_json)
            for idx, h in enumerate(hints, start=1):
                if isinstance(h, dict) and str(h.get("content", "")).strip():
                    db.add(Hint(
                        challenge_id=ch.id,
                        content=str(h["content"]).strip(),
                        cost=max(0, int(h.get("cost") or 10)),
                        order=idx,
                    ))
        except ValueError:
            pass

    sub.status = "approved"
    sub.published_challenge_id = ch.id
    sub.reviewed_at = utcnow()
    create_event(
        db,
        kind="notification",
        severity="green",
        title="Challenge Approved!",
        message=f"Your submitted challenge '{sub.title}' ({sub.points} pts) was approved and is now live in the Arena.",
        target_user_id=sub.user_id,
    )
    db.commit()
    return {"ok": True, "challenge_id": ch.id}


@router.post("/api/admin/challenge-submissions/{sub_id}/reject")
async def api_admin_reject_submission(
    sub_id: int,
    payload: ReviewRejectPayload,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    sub = db.query(ChallengeSubmission).filter(ChallengeSubmission.id == sub_id).first()
    if not sub:
        raise HTTPException(status_code=404, detail="Submission not found.")
    if sub.status != "pending":
        raise HTTPException(status_code=400, detail="Submission already reviewed.")

    sub.status = "rejected"
    sub.admin_feedback = payload.feedback.strip() or "Rejected by admin review. Points refunded."
    sub.reviewed_at = utcnow()
    create_event(
        db,
        kind="notification",
        severity="red",
        title="Challenge Submission Rejected (Points Refunded)",
        message=f"'{sub.title}' was not approved: {sub.admin_feedback} ({sub.points} points refunded to your monthly budget.)",
        target_user_id=sub.user_id,
    )
    db.commit()
    return {"ok": True}


@router.post("/api/admin/appeals/{appeal_id}/approve")
async def api_admin_approve_appeal(
    appeal_id: int,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    appeal = db.query(SuspensionAppeal).filter(SuspensionAppeal.id == appeal_id).first()
    if not appeal:
        raise HTTPException(status_code=404, detail="Appeal not found.")
    user = db.query(User).filter(User.id == appeal.user_id).first()
    if user:
        user.is_banned = False
        user.suspended_until = None
        user.suspension_reason = None
        user.suspension_days = None
        create_event(
            db,
            kind="notification",
            severity="green",
            title="Suspension Lifted",
            message="Your suspension appeal was approved by Team BlackHatters. Your account and points have been restored.",
            target_user_id=user.id,
        )
    appeal.status = "approved"
    appeal.reviewed_at = utcnow()
    db.commit()
    return {"ok": True}


@router.post("/api/admin/appeals/{appeal_id}/dismiss")
async def api_admin_dismiss_appeal(
    appeal_id: int,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    appeal = db.query(SuspensionAppeal).filter(SuspensionAppeal.id == appeal_id).first()
    if not appeal:
        raise HTTPException(status_code=404, detail="Appeal not found.")
    appeal.status = "dismissed"
    appeal.reviewed_at = utcnow()
    db.commit()
    return {"ok": True}
