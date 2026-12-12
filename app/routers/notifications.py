import json
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import HTMLResponse
from fastapi.templating import Jinja2Templates
from pydantic import BaseModel
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_ctf_config, require_user_api, require_user_page
from app.models import CTFConfig, EventRegistration, ThreatEvent, UpcomingEvent, User
from app.services.events_service import ensure_default_events, normalize_countdown_iso
from app.services.notifications_service import (
    get_unread_counts,
    get_user_items,
    mark_read_for_user,
)
from app.services.security import attach_csrf_cookie, enforce_csrf, get_or_create_csrf_token

router = APIRouter()
templates = Jinja2Templates(directory="app/templates")


class MarkReadPayload(BaseModel):
    kind: Optional[str] = None  # "alert", "notification", or None for all


@router.get("/alerts", response_class=HTMLResponse)
def alerts_page(
    request: Request,
    user: User = Depends(require_user_page),
    db: Session = Depends(get_db),
    config: CTFConfig = Depends(get_ctf_config),
):
    items = get_user_items(db, user, kind="alert", limit=100)
    counts = get_unread_counts(db, user)
    raw_events = ensure_default_events(db)
    all_regs = db.query(EventRegistration).order_by(EventRegistration.id.asc()).all()
    reg_by_event = {}
    my_reg_events = set()
    for er in all_regs:
        uname = er.user.username if er.user else f"U{er.user_id}"
        reg_by_event.setdefault(er.event_id, []).append(uname)
        if er.user_id == user.id:
            my_reg_events.add(er.event_id)

    upcoming_events = []
    for ev in raw_events:
        slots = []
        if ev.team_slots_json:
            try:
                parsed = json.loads(ev.team_slots_json)
                if isinstance(parsed, list):
                    slots = [str(s) for s in parsed if str(s).strip()]
            except ValueError:
                slots = []
        registrants = reg_by_event.get(ev.id, [])
        upcoming_events.append({
            "id": ev.id,
            "title": ev.title,
            "description": ev.description,
            "badge_text": ev.badge_text,
            "is_hosted": ev.is_hosted,
            "event_date_label": ev.event_date_label,
            "countdown_iso": normalize_countdown_iso(ev.countdown_iso),
            "image_url": ev.image_url,
            "total_spots": ev.total_spots,
            "filled_spots": ev.filled_spots,
            "team_slots": slots,
            "allow_registration": ev.allow_registration,
            "entry_fee_lkr": int(getattr(ev, "entry_fee_lkr", 0) or 0),
            "min_players": int(getattr(ev, "min_players", 0) or 0),
            "registration_note": getattr(ev, "registration_note", None) or "",
            "is_registered": ev.id in my_reg_events,
            "registrants": registrants,
        })
    csrf_token = get_or_create_csrf_token(request)
    response = templates.TemplateResponse(
        request=request,
        name="alerts.html",
        context={
            "title": "Security & CTF Alerts",
            "current_user": user,
            "config": config,
            "items": items,
            "counts": counts,
            "upcoming_events": upcoming_events,
            "csrf_token": csrf_token,
        },
    )
    attach_csrf_cookie(response, csrf_token)
    return response


@router.get("/notifications", response_class=HTMLResponse)
def notifications_page(
    request: Request,
    user: User = Depends(require_user_page),
    db: Session = Depends(get_db),
    config: CTFConfig = Depends(get_ctf_config),
):
    items = get_user_items(db, user, kind="notification", limit=100)
    counts = get_unread_counts(db, user)
    csrf_token = get_or_create_csrf_token(request)
    response = templates.TemplateResponse(
        request=request,
        name="notifications.html",
        context={
            "title": "Notifications Feed",
            "current_user": user,
            "config": config,
            "items": items,
            "counts": counts,
            "csrf_token": csrf_token,
        },
    )
    attach_csrf_cookie(response, csrf_token)
    return response


@router.get("/api/notifications/feed")
def api_notifications_feed(
    user: User = Depends(require_user_api),
    db: Session = Depends(get_db),
):
    items = get_user_items(db, user, kind=None, limit=15)
    counts = get_unread_counts(db, user)
    if user.role == "admin":
        threats_unread = db.query(ThreatEvent).filter(ThreatEvent.is_resolved.is_(False)).count()
    else:
        threats_unread = (
            db.query(ThreatEvent)
            .filter(ThreatEvent.user_id == user.id, ThreatEvent.is_resolved.is_(False))
            .count()
        )
    return {
        "alerts_unread": counts["alerts_unread"],
        "notifications_unread": counts["notifications_unread"],
        "threats_unread": threats_unread,
        "recent": [
            {
                "id": i["id"],
                "kind": i["kind"],
                "severity": i["severity"],
                "title": i["title"],
                "message": i["message"],
                "is_read": i["is_read"],
                "created_at": i["created_at_iso"],
            }
            for i in items
        ],
    }


@router.post("/api/notifications/read-all")
async def api_mark_read_all(
    payload: MarkReadPayload,
    user: User = Depends(require_user_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    marked = mark_read_for_user(db, user, kind=payload.kind)
    counts = get_unread_counts(db, user)
    return {"ok": True, "marked": marked, **counts}


def _event_reg_summary(db: Session, ev: UpcomingEvent, user_id: int) -> dict:
    regs = (
        db.query(EventRegistration)
        .filter(EventRegistration.event_id == ev.id)
        .order_by(EventRegistration.id.asc())
        .all()
    )
    registrants = [r.user.username if r.user else f"U{r.user_id}" for r in regs]
    is_reg = any(r.user_id == user_id for r in regs)
    return {
        "ok": True,
        "event_id": ev.id,
        "is_registered": is_reg,
        "filled_spots": ev.filled_spots,
        "total_spots": ev.total_spots,
        "min_players": int(getattr(ev, "min_players", 0) or 0),
        "entry_fee_lkr": int(getattr(ev, "entry_fee_lkr", 0) or 0),
        "registrants": registrants,
    }


@router.post("/api/events/{event_id}/register")
async def api_register_for_event(
    event_id: int,
    user: User = Depends(require_user_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    ev = db.query(UpcomingEvent).filter(UpcomingEvent.id == event_id).first()
    if not ev:
        raise HTTPException(status_code=404, detail="Event not found.")
    if not ev.allow_registration:
        raise HTTPException(status_code=400, detail="Registration is closed for this event.")

    existing = (
        db.query(EventRegistration)
        .filter(EventRegistration.event_id == ev.id, EventRegistration.user_id == user.id)
        .first()
    )
    if existing:
        return _event_reg_summary(db, ev, user.id)

    if ev.filled_spots >= ev.total_spots:
        raise HTTPException(status_code=400, detail="All spots for this event are currently full.")

    try:
        db.add(EventRegistration(event_id=ev.id, user_id=user.id))
        ev.filled_spots = min(ev.total_spots, ev.filled_spots + 1)
        db.commit()
    except IntegrityError:
        db.rollback()
    db.refresh(ev)
    return _event_reg_summary(db, ev, user.id)


@router.delete("/api/events/{event_id}/register")
async def api_unregister_from_event(
    event_id: int,
    user: User = Depends(require_user_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    ev = db.query(UpcomingEvent).filter(UpcomingEvent.id == event_id).first()
    if not ev:
        raise HTTPException(status_code=404, detail="Event not found.")

    existing = (
        db.query(EventRegistration)
        .filter(EventRegistration.event_id == ev.id, EventRegistration.user_id == user.id)
        .first()
    )
    if existing:
        db.delete(existing)
        ev.filled_spots = max(0, ev.filled_spots - 1)
        db.commit()
        db.refresh(ev)
    return _event_reg_summary(db, ev, user.id)
