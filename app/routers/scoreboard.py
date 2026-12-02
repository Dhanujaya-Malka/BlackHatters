import asyncio
import json

from fastapi import APIRouter, Depends, Request
from fastapi.responses import HTMLResponse, StreamingResponse
from fastapi.templating import Jinja2Templates
from sqlalchemy.orm import Session

from app.database import SessionLocal, get_db
from app.dependencies import get_ctf_config, require_user_api, require_user_page
from app.models import CTFConfig, User
from app.services.scoring import ensure_active_season, get_scoreboard_data, get_scoreboard_timeline
from app.services.security import attach_csrf_cookie, get_or_create_csrf_token

router = APIRouter()
templates = Jinja2Templates(directory="app/templates")


def _build_scoreboard_payload(db: Session, config: CTFConfig, user: User) -> dict:
    season_num, season_start, season_end = ensure_active_season(db, config)
    board = get_scoreboard_data(db, config)
    timeline = get_scoreboard_timeline(db, config, top_n=8)
    my_entity_id = user.team_id if config.user_mode == "teams" else user.id
    online_total = sum(1 for row in board if row.get("is_online"))
    return {
        "is_frozen": config.is_frozen,
        "is_paused": config.is_paused,
        "user_mode": config.user_mode,
        "my_entity_id": my_entity_id,
        "challengers_total": len(board),
        "online_total": online_total,
        "season_number": season_num,
        "season_started_at": season_start.isoformat() + "Z",
        "season_ends_at": season_end.isoformat() + "Z",
        "scoreboard": [
            {
                "rank": row["rank"],
                "id": row["id"],
                "name": row["name"],
                "avatar_url": row.get("avatar_url"),
                "banner_url": row.get("banner_url"),
                "score": row["score"],
                "solves_count": row["solves_count"],
                "hints_cost": row["hints_cost"],
                "is_online": bool(row.get("is_online")),
                "online_count": int(row.get("online_count", 0)),
                "last_solve": row["last_solve_iso"],
            }
            for row in board
        ],
        "timeline": timeline,
    }


@router.get("/scoreboard", response_class=HTMLResponse)
def scoreboard_page(
    request: Request,
    user: User = Depends(require_user_page),
    db: Session = Depends(get_db),
    config: CTFConfig = Depends(get_ctf_config),
):
    payload = _build_scoreboard_payload(db, config, user)
    csrf_token = get_or_create_csrf_token(request)
    response = templates.TemplateResponse(
        request=request,
        name="scoreboard.html",
        context={
            "title": "Live Scoreboard",
            "current_user": user,
            "config": config,
            "payload": payload,
            "csrf_token": csrf_token,
        },
    )
    attach_csrf_cookie(response, csrf_token)
    return response


@router.get("/api/scoreboard")
def api_scoreboard(
    user: User = Depends(require_user_api),
    db: Session = Depends(get_db),
    config: CTFConfig = Depends(get_ctf_config),
):
    return _build_scoreboard_payload(db, config, user)


@router.get("/api/scoreboard/stream")
async def api_scoreboard_stream(
    request: Request,
    user: User = Depends(require_user_api),
):
    """Server-Sent Events endpoint pushing scoreboard updates automatically."""

    async def event_generator():
        last_digest = None
        while True:
            if await request.is_disconnected():
                break

            db = SessionLocal()
            try:
                config = db.query(CTFConfig).first()
                if config:
                    data = _build_scoreboard_payload(db, config, user)
                    serialized = json.dumps(data)
                    if serialized != last_digest:
                        last_digest = serialized
                        yield f"event: update\ndata: {serialized}\n\n"
                    else:
                        yield ": keepalive\n\n"
            finally:
                db.close()

            await asyncio.sleep(1.5)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
