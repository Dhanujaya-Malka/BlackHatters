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


def ensure_active_season(db: Session, config: CTFConfig) -> Tuple[int, datetime, datetime]:
    """
    Ensure the current 45-day (1 month 15 days) scoreboard season is active.
    Automatically rolls over to the next season when season_ends_at is reached.
    """
    dur_days = max(1, int(getattr(config, "season_duration_days", 45) or 45))
    changed = False
    if not getattr(config, "season_started_at", None):
        config.season_started_at = utcnow()
        if not getattr(config, "season_number", None):
            config.season_number = 1
        changed = True

    now = utcnow()
    start_at = config.season_started_at
    end_at = start_at + timedelta(days=dur_days)
    while now >= end_at:
        config.season_number = (config.season_number or 1) + 1
        start_at = end_at
        config.season_started_at = start_at
        end_at = start_at + timedelta(days=dur_days)
        changed = True

    if changed:
        db.commit()
    return int(config.season_number or 1), start_at, end_at


def _season_filter_start(db: Session, config: CTFConfig) -> Optional[datetime]:
    """Return the lower timestamp bound for scoreboard queries (None during Season 1)."""
    season_num, start_at, _ = ensure_active_season(db, config)
    return start_at if season_num > 1 else None


def _compute_season_score(
    solves: list,
    hints: list,
    ais: list,
    season_start: Optional[datetime],
) -> Tuple[int, int, int]:
    """
    Compute (total_score, current_season_solves_count, carryover_pts).
    When season_start is set (Season 2+), prior-season net points carry over at 10% (points * 0.1).
    """
    if not season_start:
        net = sum(s.points for s in solves) - sum(h.cost for h in hints) - sum(a.cost for a in ais)
        return net, len(solves), 0

    cur_solves = [s for s in solves if s.solved_at >= season_start]
    cur_hints = [h for h in hints if h.unlocked_at >= season_start]
    cur_ais = [a for a in ais if a.created_at >= season_start]

    prior_solves = [s for s in solves if s.solved_at < season_start]
    prior_hints = [h for h in hints if h.unlocked_at < season_start]
    prior_ais = [a for a in ais if a.created_at < season_start]

    prior_net = (
        sum(s.points for s in prior_solves)
        - sum(h.cost for h in prior_hints)
        - sum(a.cost for a in prior_ais)
    )
    carryover = int(max(0, prior_net) * 0.1)
    cur_net = (
        sum(s.points for s in cur_solves)
        - sum(h.cost for h in cur_hints)
        - sum(a.cost for a in cur_ais)
    )
    return cur_net + carryover, len(cur_solves), carryover


def get_entity_score(db: Session, user: User, config: CTFConfig, lifetime: bool = True) -> int:
    """Return total score for a user/team (lifetime=True for all-time profile points, False for current season with 10% carryover)."""
    season_start: Optional[datetime] = None
    if not lifetime:
        season_start = _season_filter_start(db, config)

    if config.user_mode == "teams":
        if not user.team_id:
            return 0
        solves = db.query(Solve).filter(Solve.team_id == user.team_id).all()
        hints = db.query(HintUnlock).filter(HintUnlock.team_id == user.team_id).all()
        ais = db.query(AIHintLog).filter(AIHintLog.team_id == user.team_id).all()
        total, _, _ = _compute_season_score(solves, hints, ais, season_start)
        return total

    solves = db.query(Solve).filter(Solve.user_id == user.id).all()
    hints = db.query(HintUnlock).filter(HintUnlock.user_id == user.id).all()
    ais = db.query(AIHintLog).filter(AIHintLog.user_id == user.id).all()
    total, _, _ = _compute_season_score(solves, hints, ais, season_start)
    return total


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

    season_start = _season_filter_start(db, config)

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

            score, season_solves_count, _ = _compute_season_score(solves, hints, ais, season_start)
            cur_solves = [s for s in solves if not season_start or s.solved_at >= season_start]
            cur_hints = [h for h in hints if not season_start or h.unlocked_at >= season_start]
            cur_ais = [a for a in ais if not season_start or a.created_at >= season_start]
            last_solve = max((s.solved_at for s in cur_solves), default=None)
            rows.append({
                "id": team.id,
                "name": team.name,
                "type": "team",
                "avatar_url": next((m.avatar_url for m in verified_members if m.avatar_url), None),
                "banner_url": next((m.banner_url for m in verified_members if m.banner_url), None),
                "score": score,
                "solves_count": season_solves_count,
                "hints_cost": sum(h.cost for h in cur_hints) + sum(a.cost for a in cur_ais),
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

            score, season_solves_count, _ = _compute_season_score(solves, hints, ais, season_start)
            cur_solves = [s for s in solves if not season_start or s.solved_at >= season_start]
            cur_hints = [h for h in hints if not season_start or h.unlocked_at >= season_start]
            cur_ais = [a for a in ais if not season_start or a.created_at >= season_start]
            last_solve = max((s.solved_at for s in cur_solves), default=None)
            rows.append({
                "id": u.id,
                "name": u.username,
                "type": "user",
                "role": u.role,
                "avatar_url": u.avatar_url,
                "banner_url": u.banner_url,
                "score": score,
                "solves_count": season_solves_count,
                "hints_cost": sum(h.cost for h in cur_hints) + sum(a.cost for a in cur_ais),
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
    season_start = _season_filter_start(db, config)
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

        all_solves = solves_q.all()
        all_hints = hints_q.all()
        all_ais = ai_q.all()
        _, _, carryover = _compute_season_score(all_solves, all_hints, all_ais, season_start)
        if season_start and carryover > 0:
            events.append((season_start, carryover))

        for s in all_solves:
            if not season_start or s.solved_at >= season_start:
                events.append((s.solved_at, s.points))
        for h in all_hints:
            if h.cost and (not season_start or h.unlocked_at >= season_start):
                events.append((h.unlocked_at, -h.cost))
        for a in all_ais:
            if a.cost and (not season_start or a.created_at >= season_start):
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
