import math
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy.orm import Session

from app.models import (
    AIHintLog,
    CTFConfig,
    Challenge,
    ChallengeSubmission,
    HintUnlock,
    Solve,
    Team,
    User,
    UserSession,
    utcnow,
)


def calculate_dynamic_points(challenge: Challenge, solve_count: int) -> int:
    """
    Calculate current challenge points using parabolic decay.
    1st solve retains initial_points; subsequent solves decay toward min_points.
    """
    if not challenge.is_dynamic:
        return challenge.points

    decay = max(1, challenge.decay)
    effective_solves = max(0, solve_count - 1)
    ratio = min(1.0, effective_solves / decay)
    value = challenge.min_points + (challenge.initial_points - challenge.min_points) * (1.0 - (ratio ** 2))
    return max(challenge.min_points, int(math.ceil(value)))


def sync_challenge_points(db: Session, challenge: Challenge) -> int:
    """Recalculate dynamic points for a challenge and sync existing Solve rows."""
    if not challenge.is_dynamic:
        return challenge.points

    solve_count = db.query(Solve).filter(Solve.challenge_id == challenge.id).count()
    new_points = calculate_dynamic_points(challenge, solve_count)
    challenge.points = new_points
    db.query(Solve).filter(Solve.challenge_id == challenge.id).update({"points": new_points})
    return new_points


def get_entity_score(db: Session, user: User, config: CTFConfig) -> int:
    """Return total current score for a user (or their team in teams mode)."""
    if config.user_mode == "teams":
        if not user.team_id:
            return 0
        solve_pts = sum(
            s.points for s in db.query(Solve).filter(Solve.team_id == user.team_id).all()
        )
        hint_cost = sum(
            h.cost for h in db.query(HintUnlock).filter(HintUnlock.team_id == user.team_id).all()
        )
        ai_cost = sum(
            a.cost for a in db.query(AIHintLog).filter(AIHintLog.team_id == user.team_id).all()
        )
        return solve_pts - hint_cost - ai_cost

    solve_pts = sum(
        s.points for s in db.query(Solve).filter(Solve.user_id == user.id).all()
    )
    hint_cost = sum(
        h.cost for h in db.query(HintUnlock).filter(HintUnlock.user_id == user.id).all()
    )
    ai_cost = sum(
        a.cost for a in db.query(AIHintLog).filter(AIHintLog.user_id == user.id).all()
    )
    return solve_pts - hint_cost - ai_cost


MONTHLY_SUBMISSION_BUDGET = 3000


def get_monthly_submission_budget(db: Session, user: User) -> int:
    """Return remaining monthly challenge-submission points (3,000 pts/month, resets on the 1st)."""
    now = utcnow()
    month_start = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    used = sum(
        cs.points
        for cs in db.query(ChallengeSubmission)
        .filter(
            ChallengeSubmission.user_id == user.id,
            ChallengeSubmission.status.in_(["pending", "approved"]),
            ChallengeSubmission.created_at >= month_start,
        )
        .all()
    )
    return max(0, MONTHLY_SUBMISSION_BUDGET - used)


def get_scoreboard_data(
    db: Session,
    config: CTFConfig,
    include_frozen_live: bool = False,
) -> List[Dict[str, Any]]:
    """
    Compute ranked scoreboard rows.
    Tie-breaker: higher score first, then earlier last-solve timestamp, then earlier creation.
    Respects scoreboard freeze unless include_frozen_live=True (for admin view/export).
    """
    cutoff: Optional[datetime] = None
    if config.is_frozen and config.frozen_at and not include_frozen_live:
        cutoff = config.frozen_at

    online_cutoff = utcnow() - timedelta(seconds=90)
    online_user_ids = {
        row[0]
        for row in db.query(UserSession.user_id)
        .filter(
            UserSession.is_active.is_(True),
            UserSession.last_seen_at >= online_cutoff,
        )
        .distinct()
        .all()
    }

    rows: List[Dict[str, Any]] = []

    if config.user_mode == "teams":
        teams = db.query(Team).filter(Team.is_banned.is_(False)).all()
        for team in teams:
            verified_members = [m for m in team.members if not m.is_banned and m.is_verified]
            solves_q = db.query(Solve).filter(Solve.team_id == team.id)
            hints_q = db.query(HintUnlock).filter(HintUnlock.team_id == team.id)
            ai_q = db.query(AIHintLog).filter(AIHintLog.team_id == team.id)
            if cutoff:
                solves_q = solves_q.filter(Solve.solved_at <= cutoff)
                hints_q = hints_q.filter(HintUnlock.unlocked_at <= cutoff)
                ai_q = ai_q.filter(AIHintLog.created_at <= cutoff)

            solves = solves_q.all()
            if len(verified_members) == 0 and len(solves) == 0:
                continue

            hints = hints_q.all()
            ais = ai_q.all()
            online_members = sum(1 for m in verified_members if m.id in online_user_ids)

            score = sum(s.points for s in solves) - sum(h.cost for h in hints) - sum(a.cost for a in ais)
            last_solve = max((s.solved_at for s in solves), default=None)
            rows.append({
                "id": team.id,
                "name": team.name,
                "type": "team",
                "avatar_url": next((m.avatar_url for m in verified_members if m.avatar_url), None),
                "banner_url": next((m.banner_url for m in verified_members if m.banner_url), None),
                "score": score,
                "solves_count": len(solves),
                "hints_cost": sum(h.cost for h in hints) + sum(a.cost for a in ais),
                "is_online": online_members > 0,
                "online_count": online_members,
                "last_solve": last_solve,
                "last_solve_iso": last_solve.isoformat() + "Z" if last_solve else None,
                "created_at": team.created_at,
            })
    else:
        all_users = (
            db.query(User)
            .filter(User.is_banned.is_(False), User.is_verified.is_(True))
            .all()
        )
        for u in all_users:
            solves_q = db.query(Solve).filter(Solve.user_id == u.id)
            hints_q = db.query(HintUnlock).filter(HintUnlock.user_id == u.id)
            ai_q = db.query(AIHintLog).filter(AIHintLog.user_id == u.id)
            if cutoff:
                solves_q = solves_q.filter(Solve.solved_at <= cutoff)
                hints_q = hints_q.filter(HintUnlock.unlocked_at <= cutoff)
                ai_q = ai_q.filter(AIHintLog.created_at <= cutoff)

            solves = solves_q.all()
            if u.role == "admin" and len(solves) == 0:
                continue

            hints = hints_q.all()
            ais = ai_q.all()
            is_online = u.id in online_user_ids

            score = sum(s.points for s in solves) - sum(h.cost for h in hints) - sum(a.cost for a in ais)
            last_solve = max((s.solved_at for s in solves), default=None)
            rows.append({
                "id": u.id,
                "name": u.username,
                "type": "user",
                "role": u.role,
                "avatar_url": u.avatar_url,
                "banner_url": u.banner_url,
                "score": score,
                "solves_count": len(solves),
                "hints_cost": sum(h.cost for h in hints) + sum(a.cost for a in ais),
                "is_online": is_online,
                "online_count": 1 if is_online else 0,
                "last_solve": last_solve,
                "last_solve_iso": last_solve.isoformat() + "Z" if last_solve else None,
                "created_at": u.created_at,
            })

    rows.sort(
        key=lambda r: (
            -r["score"],
            r["last_solve"] if r["last_solve"] is not None else datetime.max,
            r["created_at"],
        )
    )

    for idx, r in enumerate(rows, start=1):
        r["rank"] = idx

    return rows


def get_scoreboard_timeline(
    db: Session,
    config: CTFConfig,
    top_n: int = 8,
) -> List[Dict[str, Any]]:
    """
    Build cumulative score progression series for the top N competitors
    so the UI can plot a live rank-over-time chart.
    """
    board = get_scoreboard_data(db, config)[:top_n]
    cutoff = config.frozen_at if (config.is_frozen and config.frozen_at) else None

    series: List[Dict[str, Any]] = []
    for entry in board:
        events: List[Tuple[datetime, int]] = []
        if config.user_mode == "teams":
            solves_q = db.query(Solve).filter(Solve.team_id == entry["id"])
            hints_q = db.query(HintUnlock).filter(HintUnlock.team_id == entry["id"])
            ai_q = db.query(AIHintLog).filter(AIHintLog.team_id == entry["id"])
        else:
            solves_q = db.query(Solve).filter(Solve.user_id == entry["id"])
            hints_q = db.query(HintUnlock).filter(HintUnlock.user_id == entry["id"])
            ai_q = db.query(AIHintLog).filter(AIHintLog.user_id == entry["id"])

        if cutoff:
            solves_q = solves_q.filter(Solve.solved_at <= cutoff)
            hints_q = hints_q.filter(HintUnlock.unlocked_at <= cutoff)
            ai_q = ai_q.filter(AIHintLog.created_at <= cutoff)

        for s in solves_q.all():
            events.append((s.solved_at, s.points))
        for h in hints_q.all():
            if h.cost:
                events.append((h.unlocked_at, -h.cost))
        for a in ai_q.all():
            if a.cost:
                events.append((a.created_at, -a.cost))

        events.sort(key=lambda e: e[0])
        running = 0
        points_series = []
        for ts, delta in events:
            running += delta
            points_series.append({"t": ts.isoformat() + "Z", "y": running})

        series.append({
            "name": entry["name"],
            "rank": entry["rank"],
            "points": points_series,
        })

    return series
