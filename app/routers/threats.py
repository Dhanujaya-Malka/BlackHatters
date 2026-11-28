from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import HTMLResponse
from fastapi.templating import Jinja2Templates
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_ctf_config, require_admin_api, require_user_page
from app.models import CTFConfig, ThreatEvent, User, UserSession
from app.services.security import attach_csrf_cookie, enforce_csrf, get_or_create_csrf_token
from app.services.threat_detector import DEFAULT_CTF_RULES

router = APIRouter()
templates = Jinja2Templates(directory="app/templates")


@router.get("/threats", response_class=HTMLResponse)
def threats_page(
    request: Request,
    user: User = Depends(require_user_page),
    db: Session = Depends(get_db),
    config: CTFConfig = Depends(get_ctf_config),
):
    if user.role == "admin":
        threats = (
            db.query(ThreatEvent)
            .order_by(ThreatEvent.is_resolved.asc(), ThreatEvent.created_at.desc())
            .limit(100)
            .all()
        )
        active_sessions = (
            db.query(UserSession)
            .filter(UserSession.is_active.is_(True))
            .order_by(UserSession.last_seen_at.desc())
            .limit(50)
            .all()
        )
    else:
        threats = (
            db.query(ThreatEvent)
            .filter(ThreatEvent.user_id == user.id)
            .order_by(ThreatEvent.created_at.desc())
            .limit(50)
            .all()
        )
        active_sessions = (
            db.query(UserSession)
            .filter(UserSession.user_id == user.id, UserSession.is_active.is_(True))
            .order_by(UserSession.last_seen_at.desc())
            .limit(20)
            .all()
        )

    unresolved_count = sum(1 for t in threats if not t.is_resolved)
    rules_text = (config.ctf_rules or "").strip() or DEFAULT_CTF_RULES

    csrf_token = get_or_create_csrf_token(request)
    response = templates.TemplateResponse(
        request=request,
        name="threats.html",
        context={
            "title": "Threats & CTF Rules",
            "current_user": user,
            "config": config,
            "threats": threats,
            "active_sessions": active_sessions,
            "unresolved_count": unresolved_count,
            "rules_text": rules_text,
            "csrf_token": csrf_token,
        },
    )
    attach_csrf_cookie(response, csrf_token)
    return response


@router.post("/api/admin/threats/{threat_id}/resolve")
async def api_resolve_threat(
    threat_id: int,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    threat = db.query(ThreatEvent).filter(ThreatEvent.id == threat_id).first()
    if not threat:
        raise HTTPException(status_code=404, detail="Threat event not found.")
    threat.is_resolved = True
    db.commit()
    return {"ok": True, "is_resolved": threat.is_resolved}


@router.delete("/api/admin/threats/{threat_id}")
async def api_delete_threat(
    threat_id: int,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    threat = db.query(ThreatEvent).filter(ThreatEvent.id == threat_id).first()
    if not threat:
        raise HTTPException(status_code=404, detail="Threat event not found.")
    db.delete(threat)
    db.commit()
    return {"ok": True}


@router.post("/api/admin/sessions/{session_id}/revoke")
async def api_revoke_session(
    session_id: int,
    admin: User = Depends(require_admin_api),
    db: Session = Depends(get_db),
    _: None = Depends(enforce_csrf),
):
    sess = db.query(UserSession).filter(UserSession.id == session_id).first()
    if not sess:
        raise HTTPException(status_code=404, detail="Session not found.")
    sess.is_active = False
    db.commit()
    return {"ok": True}
