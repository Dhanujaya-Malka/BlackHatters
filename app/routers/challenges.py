from collections import defaultdict
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import FileResponse, HTMLResponse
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
    Hint,
    HintUnlock,
    Solve,
    User,
    utcnow,
)
from app.services.ai_hints import request_ai_hint
from app.services.file_service import safe_resolve_upload_path
from app.services.flag_checker import process_flag_submission
from app.services.rate_limit import get_client_ip, get_user_or_ip_key, limiter
from app.services.scoring import get_entity_score
from app.services.security import attach_csrf_cookie, enforce_csrf, get_or_create_csrf_token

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


@router.get("/challenges", response_class=HTMLResponse)
def challenges_page(
    request: Request,
    user: User = Depends(require_user_page),
    db: Session = Depends(get_db),
    config: CTFConfig = Depends(get_ctf_config),
):
    query = db.query(Challenge)
    if user.role != "admin":
        query = query.filter(Challenge.is_hidden.is_(False))
    all_challenges = query.order_by(Challenge.points.asc(), Challenge.id.asc()).all()

    solved_ids = _get_solved_challenge_ids(db, user, config)
    grouped: Dict[str, List[Dict[str, Any]]] = defaultdict(list)

    for ch in all_challenges:
        solve_count = db.query(Solve).filter(Solve.challenge_id == ch.id).count()
        grouped[ch.category].append({
            "id": ch.id,
            "title": ch.title,
            "category": ch.category,
            "points": ch.points,
            "is_dynamic": ch.is_dynamic,
            "is_hidden": ch.is_hidden,
            "solved": ch.id in solved_ids,
            "solves_count": solve_count,
            "expires_at_iso": (ch.expires_at.isoformat() + "Z") if ch.expires_at else None,
            "summary": (ch.description[:95] + "...") if len(ch.description) > 95 else ch.description,
        })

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
            "csrf_token": csrf_token,
        },
    )
    attach_csrf_cookie(response, csrf_token)
    return response


@router.get("/api/challenges/{challenge_id}")
def get_challenge_detail(
    challenge_id: int,
    user: User = Depends(require_user_api),
    db: Session = Depends(get_db),
    config: CTFConfig = Depends(get_ctf_config),
):
    ch = db.query(Challenge).filter(Challenge.id == challenge_id).first()
    if not ch or (ch.is_hidden and user.role != "admin"):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Challenge not found.")

    if ch.expires_at and ch.expires_at <= utcnow():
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
        "expires_at": (ch.expires_at.isoformat() + "Z") if ch.expires_at else None,
        "is_expired": bool(ch.expires_at and ch.expires_at <= utcnow()),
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
    ch = db.query(Challenge).filter(Challenge.id == challenge_id).first()
    if not ch or (ch.is_hidden and user.role != "admin"):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Challenge not found.")

    if ch.expires_at and ch.expires_at <= utcnow():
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
    hint_id: int,
    user: User = Depends(require_user_api),
    db: Session = Depends(get_db),
    config: CTFConfig = Depends(get_ctf_config),
    _: None = Depends(enforce_csrf),
):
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
    file_id: int,
    user: User = Depends(require_user_api),
    db: Session = Depends(get_db),
):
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
