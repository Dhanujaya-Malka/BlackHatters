import json
from collections import defaultdict
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional, Tuple

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile, status
from fastapi.responses import FileResponse, HTMLResponse, RedirectResponse
from fastapi.templating import Jinja2Templates
from pydantic import BaseModel, Field
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.dependencies import get_ctf_config, require_user_api, require_user_page
from app.models import (
    AIHintLog,
    CTFConfig,
    Challenge,
    ChallengeFile,
    ChallengeSubmission,
    ChallengeSubmissionFile,
    Hint,
    HintUnlock,
    Solve,
    User,
    UserChallengeExtension,
    utcnow,
)
from app.services.ai_hints import request_ai_hint
from app.services.file_service import delete_stored_file, safe_resolve_upload_path, validate_and_save_upload
from app.services.flag_checker import process_flag_submission, validate_regex_pattern
from app.services.rate_limit import get_client_ip, get_user_or_ip_key, limiter
from app.services.scoring import get_entity_score, get_monthly_submission_budget
from app.services.security import attach_csrf_cookie, enforce_csrf, get_or_create_csrf_token
from app.services.threat_detector import is_kali_browser

router = APIRouter()
templates = Jinja2Templates(directory="app/templates")

CATEGORY_ORDER = ["Web", "Network", "Crypto", "Forensics", "Misc"]


class FlagSubmitPayload(BaseModel):
    flag: str = Field(..., min_length=1, max_length=255)


class AIHintPayload(BaseModel):
    question: str = Field(..., min_length=1, max_length=500)


def _get_solved_challenge_ids(db: Session, user: User, config: CTFConfig) -> set[int]:
    if config.user_mode == "teams":
        if not user.team_id:
            return set()
        return {s.challenge_id for s in db.query(Solve.challenge_id).filter(Solve.team_id == user.team_id).all()}
    return {s.challenge_id for s in db.query(Solve.challenge_id).filter(Solve.user_id == user.id).all()}


def _get_unlocked_hint_ids(db: Session, user: User, config: CTFConfig) -> set[int]:
    if config.user_mode == "teams":
        if not user.team_id:
            return set()
        return {u.hint_id for u in db.query(HintUnlock.hint_id).filter(HintUnlock.team_id == user.team_id).all()}
    return {u.hint_id for u in db.query(HintUnlock.hint_id).filter(HintUnlock.user_id == user.id).all()}


def _has_kali_challenge_access(request: Request, user: User, config: CTFConfig) -> bool:
    if not getattr(config, "require_kali_for_challenges", True):
        return True
    if user.role == "admin":
        return True
    return is_kali_browser(request.headers.get("user-agent"))


def _require_kali_for_challenges(request: Request, user: User, config: CTFConfig) -> None:
    if not _has_kali_challenge_access(request, user, config):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Challenges are locked. Please log in from a Kali Linux browser to open challenges.",
        )


def _get_effective_challenge_expiry(
    db: Session,
    user: User,
    ch: Challenge,
    ext_map: Optional[Dict[int, datetime]] = None,
) -> Tuple[Optional[datetime], bool]:
    """
    Return (effective_expires_at, is_extended) for a specific user & challenge.
    - Newcomers (within 5 days of registration/verification) get at least 5 days on any expired/short-window challenge.
    - Admins can also grant per-user extensions on expired challenges via UserChallengeExtension.
    """
    if ch.expires_at is None:
        return None, False

    now = utcnow()
    effective_exp = ch.expires_at
    is_extended = False

    grace_until = getattr(user, "grace_until", None)
    if grace_until is None and getattr(user, "created_at", None):
        if (now - user.created_at) < timedelta(days=5):
            grace_until = user.created_at + timedelta(days=5)

    if grace_until and grace_until > now and effective_exp < grace_until:
        effective_exp = grace_until
        is_extended = True

    if ext_map is not None:
        user_ext = ext_map.get(ch.id)
    else:
        ext_row = (
            db.query(UserChallengeExtension)
            .filter(UserChallengeExtension.user_id == user.id, UserChallengeExtension.challenge_id == ch.id)
            .first()
        )
        user_ext = ext_row.extended_until if ext_row else None

    if user_ext and user_ext > effective_exp:
        effective_exp = user_ext
        is_extended = True

    return effective_exp, is_extended


@router.get("/challenges", response_class=HTMLResponse)
def challenges_page(
    request: Request,
    user: User = Depends(require_user_page),
    db: Session = Depends(get_db),
    config: CTFConfig = Depends(get_ctf_config),
):
    if getattr(user, "must_change_password", False):
        return RedirectResponse(url="/profile?reset=1#password-panel", status_code=302)
    query = db.query(Challenge)
    if user.role != "admin":
        query = query.filter(Challenge.is_hidden.is_(False))
    all_challenges = query.order_by(Challenge.points.asc(), Challenge.id.asc()).all()

    solved_ids = _get_solved_challenge_ids(db, user, config)
    ext_rows = (
        db.query(UserChallengeExtension)
        .filter(UserChallengeExtension.user_id == user.id)
        .all()
    )
    ext_map = {r.challenge_id: r.extended_until for r in ext_rows}
    now = utcnow()

    grouped: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
    solved_challenges: List[Dict[str, Any]] = []
    expired_challenges: List[Dict[str, Any]] = []

    for ch in all_challenges:
        solve_count = db.query(Solve).filter(Solve.challenge_id == ch.id).count()
        eff_exp, is_extended = _get_effective_challenge_expiry(db, user, ch, ext_map)
        is_solved = ch.id in solved_ids
        is_expired = bool(eff_exp and eff_exp <= now)
        card = {
            "id": ch.id,
            "title": ch.title,
            "category": ch.category,
            "points": ch.points,
            "is_dynamic": ch.is_dynamic,
            "is_hidden": ch.is_hidden,
            "solved": is_solved,
            "is_expired": is_expired,
            "is_extended": is_extended,
            "solves_count": solve_count,
            "created_at_iso": (ch.created_at.isoformat() + "Z") if ch.created_at else None,
            "expires_at_iso": (eff_exp.isoformat() + "Z") if eff_exp else None,
            "summary": (ch.description[:95] + "...") if len(ch.description) > 95 else ch.description,
        }
        if is_solved:
            solved_challenges.append(card)
        elif is_expired:
            expired_challenges.append(card)
        else:
            grouped[ch.category].append(card)

    ordered_groups = []
    seen = set()
    for cat in CATEGORY_ORDER:
        if cat in grouped:
            ordered_groups.append((cat, grouped[cat]))
            seen.add(cat)
    for cat, items in grouped.items():
        if cat not in seen:
            ordered_groups.append((cat, items))

    score = get_entity_score(db, user, config)
    csrf_token = get_or_create_csrf_token(request)
    response = templates.TemplateResponse(
        request=request,
        name="challenges.html",
        context={
            "title": "Challenge Arena",
            "current_user": user,
            "config": config,
            "score": score,
            "solved_count": len(solved_ids),
            "total_count": len(all_challenges),
            "ordered_groups": ordered_groups,
            "solved_challenges": solved_challenges,
            "expired_challenges": expired_challenges,
            "kali_unlocked": _has_kali_challenge_access(request, user, config),
            "csrf_token": csrf_token,
        },
    )
    attach_csrf_cookie(response, csrf_token)
    return response


@router.get("/api/challenges/{challenge_id}")
def get_challenge_detail(
    request: Request,
    challenge_id: int,
    user: User = Depends(require_user_api),
    db: Session = Depends(get_db),
    config: CTFConfig = Depends(get_ctf_config),
):
    _require_kali_for_challenges(request, user, config)
    ch = db.query(Challenge).filter(Challenge.id == challenge_id).first()
    if not ch or (ch.is_hidden and user.role != "admin"):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Challenge not found.")

    eff_exp, _ = _get_effective_challenge_expiry(db, user, ch)
    if eff_exp and eff_exp <= utcnow():
        return {
            "correct": False,
            "message": "This challenge has expired. Submissions are closed.",
            "points_awarded": 0,
            "challenge_points": ch.points,
            "user_score": get_entity_score(db, user, config),
        }

    solved_ids = _get_solved_challenge_ids(db, user, config)
    unlocked_hint_ids = _get_unlocked_hint_ids(db, user, config)
    solve_count = db.query(Solve).filter(Solve.challenge_id == ch.id).count()

    # Never include flag or flag_type in client response!
    hints_payload = []
    for h in ch.hints:
        unlocked = h.id in unlocked_hint_ids
        hints_payload.append({
            "id": h.id,
            "order": h.order,
            "cost": h.cost,
            "unlocked": unlocked,
            "content": h.content if unlocked else None,
        })

    files_payload = [
        {
            "id": f.id,
            "name": f.original_filename,
            "size": f.file_size,
            "url": f"/api/files/{f.id}/download",
        }
        for f in ch.files
    ]

    ai_logs = (
        db.query(AIHintLog)
        .filter(AIHintLog.challenge_id == ch.id, AIHintLog.user_id == user.id)
        .order_by(AIHintLog.created_at.asc())
        .all()
    )

    eff_exp, is_extended = _get_effective_challenge_expiry(db, user, ch)
    return {
        "id": ch.id,
        "title": ch.title,
        "category": ch.category,
        "description": ch.description,
        "points": ch.points,
        "is_dynamic": ch.is_dynamic,
        "initial_points": ch.initial_points if ch.is_dynamic else ch.points,
        "min_points": ch.min_points if ch.is_dynamic else ch.points,
        "solved": ch.id in solved_ids,
        "solves_count": solve_count,
        "expires_at": (eff_exp.isoformat() + "Z") if eff_exp else None,
        "is_expired": bool(eff_exp and eff_exp <= utcnow()),
        "is_extended": is_extended,
        "files": files_payload,
        "hints": hints_payload,
        "ai_assistant": {
            "enabled": bool(config.ai_hints_enabled and ch.ai_hint_enabled and settings.ANTHROPIC_API_KEY),
            "cost": config.ai_hint_cost,
            "used": len(ai_logs),
            "limit": config.ai_hint_limit_per_user,
            "history": [
                {
                    "question": log.user_prompt,
                    "answer": log.ai_response,
                    "cost": log.cost,
                    "created_at": log.created_at.isoformat() + "Z",
                }
                for log in ai_logs
            ],
        },
        "user_score": get_entity_score(db, user, config),
    }


@router.post("/api/challenges/{challenge_id}/submit")
@limiter.limit(settings.RATELIMIT_FLAG_SUBMIT, key_func=get_user_or_ip_key)
async def submit_flag(
    request: Request,
    challenge_id: int,
    payload: FlagSubmitPayload,
    user: User = Depends(require_user_api),
    db: Session = Depends(get_db),
    config: CTFConfig = Depends(get_ctf_config),
    _: None = Depends(enforce_csrf),
):
    _require_kali_for_challenges(request, user, config)
    ch = db.query(Challenge).filter(Challenge.id == challenge_id).first()
    if not ch or (ch.is_hidden and user.role != "admin"):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Challenge not found.")

    eff_exp, _ = _get_effective_challenge_expiry(db, user, ch)
    if eff_exp and eff_exp <= utcnow():
        return {
            "correct": False,
            "message": "This challenge has expired. Submissions are closed.",
            "points_awarded": 0,
            "challenge_points": ch.points,
            "user_score": get_entity_score(db, user, config),
        }

    ip_addr = get_client_ip(request)
    is_correct, message, awarded = process_flag_submission(
        db=db,
        user=user,
        challenge=ch,
        submitted_flag=payload.flag,
        ip_address=ip_addr,
        config=config,
    )

    return {
        "correct": is_correct,
        "message": message,
        "points_awarded": awarded,
        "challenge_points": ch.points,
        "user_score": get_entity_score(db, user, config),
    }


@router.post("/api/hints/{hint_id}/unlock")
async def unlock_hint(
    request: Request,
    hint_id: int,
    user: User = Depends(require_user_api),
    db: Session = Depends(get_db),
    config: CTFConfig = Depends(get_ctf_config),
    _: None = Depends(enforce_csrf),
):
    _require_kali_for_challenges(request, user, config)
    hint = db.query(Hint).filter(Hint.id == hint_id).first()
    if not hint:
        raise HTTPException(status_code=404, detail="Hint not found.")

    ch = hint.challenge
    if not ch or (ch.is_hidden and user.role != "admin"):
        raise HTTPException(status_code=404, detail="Challenge not found.")

    team_id: Optional[int] = None
    if config.user_mode == "teams":
        if not user.team_id:
            raise HTTPException(status_code=400, detail="Join or create a team first.")
        team_id = user.team_id
        existing = (
            db.query(HintUnlock)
            .filter(HintUnlock.hint_id == hint.id, HintUnlock.team_id == team_id)
            .first()
        )
    else:
        existing = (
            db.query(HintUnlock)
            .filter(HintUnlock.hint_id == hint.id, HintUnlock.user_id == user.id)
            .first()
        )

    if existing:
        return {
            "ok": True,
            "already_unlocked": True,
            "content": hint.content,
            "cost": 0,
            "user_score": get_entity_score(db, user, config),
        }

    cost = max(0, hint.cost)
    if cost > 0:
        current_score = get_entity_score(db, user, config)
        if current_score < cost:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Insufficient points to unlock hint (requires {cost} pts, you have {current_score} pts).",
            )

    unlock = HintUnlock(
        hint_id=hint.id,
        user_id=user.id,
        team_id=team_id,
        cost=cost,
    )
    db.add(unlock)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        return {
            "ok": True,
            "already_unlocked": True,
            "content": hint.content,
            "cost": 0,
            "user_score": get_entity_score(db, user, config),
        }

    return {
        "ok": True,
        "already_unlocked": False,
        "content": hint.content,
        "cost": cost,
        "user_score": get_entity_score(db, user, config),
    }


@router.get("/api/files/{file_id}/download")
def download_challenge_file(
    request: Request,
    file_id: int,
    user: User = Depends(require_user_api),
    db: Session = Depends(get_db),
    config: CTFConfig = Depends(get_ctf_config),
):
    _require_kali_for_challenges(request, user, config)
    cf = db.query(ChallengeFile).filter(ChallengeFile.id == file_id).first()
    if not cf:
        raise HTTPException(status_code=404, detail="File not found.")
    if cf.challenge.is_hidden and user.role != "admin":
        raise HTTPException(status_code=404, detail="File not found.")

    path = safe_resolve_upload_path(cf.filename)
    return FileResponse(
        path=path,
        filename=cf.original_filename,
        media_type="application/octet-stream",
        headers={
            "Content-Disposition": f'attachment; filename="{cf.original_filename}"',
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.post("/api/challenges/{challenge_id}/ai-hint")
@limiter.limit(settings.RATELIMIT_AI_HINT, key_func=get_user_or_ip_key)
async def api_ai_hint(
    request: Request,
    challenge_id: int,
    payload: AIHintPayload,
    user: User = Depends(require_user_api),
    db: Session = Depends(get_db),
    config: CTFConfig = Depends(get_ctf_config),
    _: None = Depends(enforce_csrf),
):
    _require_kali_for_challenges(request, user, config)
    ch = db.query(Challenge).filter(Challenge.id == challenge_id).first()
    if not ch or (ch.is_hidden and user.role != "admin"):
        raise HTTPException(status_code=404, detail="Challenge not found.")

    log = await request_ai_hint(
        db=db,
        user=user,
        challenge=ch,
        user_question=payload.question,
        config=config,
    )
    used_count = (
        db.query(AIHintLog)
        .filter(AIHintLog.challenge_id == ch.id, AIHintLog.user_id == user.id)
        .count()
    )
    return {
        "ok": True,
        "question": log.user_prompt,
        "answer": log.ai_response,
        "cost": log.cost,
        "used": used_count,
        "limit": config.ai_hint_limit_per_user,
        "user_score": get_entity_score(db, user, config),
    }


@router.get("/submit", response_class=HTMLResponse)
def submit_challenge_page(
    request: Request,
    user: User = Depends(require_user_page),
    db: Session = Depends(get_db),
    config: CTFConfig = Depends(get_ctf_config),
):
    available_points = get_monthly_submission_budget(db, user)
    my_subs = (
        db.query(ChallengeSubmission)
        .filter(ChallengeSubmission.user_id == user.id)
        .order_by(ChallengeSubmission.created_at.desc())
        .all()
    )
    subs_payload = [
        {
            "id": s.id,
            "title": s.title,
            "category": s.category,
            "points": s.points,
            "mode": s.mode,
            "status": s.status,
            "admin_feedback": s.admin_feedback or "",
            "created_at": s.created_at.strftime("%Y-%m-%d %H:%M UTC"),
        }
        for s in my_subs
    ]
    csrf_token = get_or_create_csrf_token(request)
    response = templates.TemplateResponse(
        request=request,
        name="submit_challenge.html",
        context={
            "title": "Submit a Challenge",
            "current_user": user,
            "config": config,
            "available_points": available_points,
            "my_submissions": subs_payload,
            "csrf_token": csrf_token,
        },
    )
    attach_csrf_cookie(response, csrf_token)
    return response


@router.post("/api/submissions")
async def api_create_challenge_submission(
    mode: str = Form(...),
    title: str = Form(...),
    category: str = Form(...),
    points: int = Form(...),
    description: str = Form(...),
    connection_info: str = Form(""),
    flag: str = Form(...),
    flag_type: str = Form("static"),
    hints_json: str = Form("[]"),
    files: List[UploadFile] = File(default=[]),
    user: User = Depends(require_user_api),
    db: Session = Depends(get_db),
    config: CTFConfig = Depends(get_ctf_config),
    _: None = Depends(enforce_csrf),
):
    if mode not in ("static", "hosted"):
        raise HTTPException(status_code=400, detail="Mode must be 'static' or 'hosted'.")
    clean_title = title.strip()
    if len(clean_title) < 5 or len(clean_title) > 150:
        raise HTTPException(status_code=400, detail="Title must be 5-150 characters.")
    if points < 10 or points > 3000:
        raise HTTPException(status_code=400, detail="Points must be between 10 and 3,000.")

    available_points = get_monthly_submission_budget(db, user)
    if points > available_points:
        raise HTTPException(
            status_code=400,
            detail=f"Not enough monthly points ({available_points} remaining this month). Lower the points or withdraw a pending submission.",
        )

    clean_desc = description.strip()
    if len(clean_desc) < 30 or "BH{" not in clean_desc:
        raise HTTPException(status_code=400, detail="Description must be at least 30 characters and mention the BH{...} flag format.")

    clean_flag = flag.strip()
    if not clean_flag:
        raise HTTPException(status_code=400, detail="Flag is required.")
    if flag_type not in ("static", "case_insensitive", "regex"):
        raise HTTPException(status_code=400, detail="Invalid flag matching mode.")
    if flag_type == "regex":
        err = validate_regex_pattern(clean_flag)
        if err:
            raise HTTPException(status_code=400, detail=err)

    try:
        parsed_hints = json.loads(hints_json or "[]")
        if not isinstance(parsed_hints, list):
            parsed_hints = []
    except ValueError:
        parsed_hints = []

    clean_hints = []
    for h in parsed_hints[:3]:
        if isinstance(h, dict):
            htxt = str(h.get("content", "")).strip()
            hcost = int(h.get("cost") or 0)
            if not htxt or hcost <= 0 or hcost >= points:
                raise HTTPException(status_code=400, detail="Each hint must have text and a cost lower than the challenge points.")
            clean_hints.append({"content": htxt, "cost": hcost})

    valid_files = [f for f in files if f and f.filename]
    if len(valid_files) > 3:
        raise HTTPException(status_code=400, detail="Maximum 3 files allowed.")
    if mode == "static":
        if len(valid_files) < 1:
            raise HTTPException(status_code=400, detail="Static challenges require 1 to 3 uploaded files.")
    else:
        conn = connection_info.strip()
        if not conn:
            raise HTTPException(status_code=400, detail="Hosted challenges require a URL or nc host/port.")

    saved_files = []
    try:
        for f in valid_files:
            stored_name, orig_name, size_bytes = await validate_and_save_upload(f)
            saved_files.append((stored_name, orig_name, size_bytes))
    except Exception:
        for stored_name, _, _ in saved_files:
            delete_stored_file(stored_name)
        raise

    sub = ChallengeSubmission(
        user_id=user.id,
        mode=mode,
        title=clean_title,
        category=category.strip()[:50] or "Misc",
        points=points,
        description=clean_desc,
        connection_info=connection_info.strip()[:255] if mode == "hosted" else None,
        flag=clean_flag,
        flag_type=flag_type,
        hints_json=json.dumps(clean_hints) if clean_hints else None,
        status="pending",
    )
    db.add(sub)
    db.flush()

    for stored_name, orig_name, size_bytes in saved_files:
        db.add(ChallengeSubmissionFile(
            submission_id=sub.id,
            filename=stored_name,
            original_filename=orig_name,
            file_size=size_bytes,
        ))

    db.commit()
    db.refresh(sub)
    new_points = get_monthly_submission_budget(db, user)
    return {
        "ok": True,
        "id": sub.id,
        "available_points": new_points,
        "submission": {
            "id": sub.id,
            "title": sub.title,
            "category": sub.category,
            "points": sub.points,
            "mode": sub.mode,
            "status": sub.status,
            "admin_feedback": "",
            "created_at": sub.created_at.strftime("%Y-%m-%d %H:%M UTC"),
        },
    }


@router.post("/api/submissions/{sub_id}/withdraw")
async def api_withdraw_challenge_submission(
    sub_id: int,
    user: User = Depends(require_user_api),
    db: Session = Depends(get_db),
    config: CTFConfig = Depends(get_ctf_config),
    _: None = Depends(enforce_csrf),
):
    sub = db.query(ChallengeSubmission).filter(ChallengeSubmission.id == sub_id, ChallengeSubmission.user_id == user.id).first()
    if not sub:
        raise HTTPException(status_code=404, detail="Submission not found.")
    if sub.status != "pending":
        raise HTTPException(status_code=400, detail="Only pending submissions can be withdrawn.")

    for sf in sub.files:
        delete_stored_file(sf.filename)
    db.delete(sub)
    db.commit()
    return {"ok": True, "available_points": get_monthly_submission_budget(db, user)}
