from typing import Optional

from fastapi import APIRouter, Depends, Request
from fastapi.responses import HTMLResponse
from fastapi.templating import Jinja2Templates
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_ctf_config, require_user_api, require_user_page
from app.models import CTFConfig, ThreatEvent, User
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
