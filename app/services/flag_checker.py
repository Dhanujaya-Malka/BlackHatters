import hmac
import re
from datetime import timedelta
from typing import Optional, Tuple

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import CTFConfig, Challenge, ChallengeAttempt, Solve, Submission, User, utcnow
from app.services.notifications_service import create_event
from app.services.scoring import calculate_dynamic_points, sync_challenge_points
from app.services.threat_detector import record_threat


def validate_regex_pattern(pattern: str) -> Optional[str]:
    """
    Validate admin-supplied regex flag pattern and reject catastrophic ReDoS patterns.
    Returns an error message if invalid, or None if safe.
    """
    if len(pattern) > 255:
        return "Regex pattern too long (max 255 characters)."
    # Reject nested quantifiers such as (a+)+, (.*)+, ([a-z]+)*
    if re.search(r"\([^)]*[+*][^)]*\)[+*{]", pattern):
        return "Unsafe regex pattern (nested quantifiers are disallowed to prevent ReDoS)."
    try:
        re.compile(pattern)
    except re.error as exc:
        return f"Invalid regex pattern: {exc}"
    return None


def verify_flag(submitted: str, expected: str, flag_type: str) -> bool:
    """Compare submitted flag against expected flag strictly on the server."""
    candidate = submitted.strip()
    target = expected.strip()
    if not candidate or len(candidate) > 255:
        return False

    if flag_type == "static":
        return hmac.compare_digest(candidate.encode("utf-8"), target.encode("utf-8"))
    if flag_type == "case_insensitive":
        return hmac.compare_digest(
            candidate.lower().encode("utf-8"),
            target.lower().encode("utf-8"),
        )
    if flag_type == "regex":
        try:
            return re.fullmatch(target, candidate) is not None
        except re.error:
            return False
    return False


def check_ctf_active(config: CTFConfig, user: User) -> Optional[str]:
    """
    Verify competition timer and pause state.
    Admins can submit flags for challenge testing even while paused/pre-start.
    """
    if user.role == "admin":
        return None

    now = utcnow()
    if config.is_paused:
        return "CTF is currently paused by administrators."
    if config.start_time and now < config.start_time:
        return "CTF has not started yet."
    if config.end_time and now > config.end_time:
        return "CTF has already ended."
    return None


def is_challenge_solved_by_entity(
    db: Session,
    challenge_id: int,
    user: User,
    config: CTFConfig,
) -> bool:
    """Return True if user (or their team in teams mode) already solved this challenge."""
    if config.user_mode == "teams":
        if not user.team_id:
            return False
        return (
            db.query(Solve)
            .filter(Solve.challenge_id == challenge_id, Solve.team_id == user.team_id)
            .first()
            is not None
        )
    return (
        db.query(Solve)
        .filter(Solve.challenge_id == challenge_id, Solve.user_id == user.id)
        .first()
        is not None
    )


def process_flag_submission(
    db: Session,
    user: User,
    challenge: Challenge,
    submitted_flag: str,
    ip_address: Optional[str],
    config: CTFConfig,
) -> Tuple[bool, str, int]:
    """
    Evaluate a flag submission atomically.
    Returns (is_correct, message, points_awarded).
    Database UniqueConstraints on Solve prevent race-condition double scoring.
    """
    inactive_reason = check_ctf_active(config, user)
    if inactive_reason:
        return False, inactive_reason, 0

    if challenge.is_hidden and user.role != "admin":
        return False, "Challenge is unavailable.", 0

    team_id: Optional[int] = None
    if config.user_mode == "teams":
        if not user.team_id:
            return False, "You must create or join a team before submitting flags.", 0
        team_id = user.team_id

    if is_challenge_solved_by_entity(db, challenge.id, user, config):
        return False, "Challenge already solved.", 0

    cleaned_flag = submitted_flag.strip()[:255]
    if not cleaned_flag:
        return False, "Flag cannot be empty.", 0

    is_correct = verify_flag(cleaned_flag, challenge.flag, challenge.flag_type)

    # Always log the submission attempt for admin audit trail
    submission = Submission(
        challenge_id=challenge.id,
        user_id=user.id,
        team_id=team_id,
        submitted_flag=cleaned_flag,
        is_correct=is_correct,
        ip_address=ip_address,
    )
    db.add(submission)

    if not is_correct:
        db.commit()
        window_start = utcnow() - timedelta(seconds=60)
        recent_wrong = (
            db.query(Submission)
            .filter(
                Submission.user_id == user.id,
                Submission.is_correct == False,  # noqa: E712
                Submission.submitted_at >= window_start,
            )
            .count()
        )
        if recent_wrong >= 3:
            record_threat(
                db,
                threat_type="BRUTE_FORCE_ATTEMPT",
                title="RAPID FLAG BRUTE-FORCE",
                details=(
                    f"Operator '{user.username}' submitted {recent_wrong} incorrect flags "
                    f"within 60s on '{challenge.title}'."
                ),
                user=user,
                ip_address=ip_address,
            )
        return False, "Incorrect flag. Try again.", 0

    # Calculate points for this solve inside transaction
    current_solve_count = db.query(Solve).filter(Solve.challenge_id == challenge.id).count()
    awarded_points = (
        calculate_dynamic_points(challenge, current_solve_count + 1)
        if challenge.is_dynamic
        else challenge.points
    )

    solve = Solve(
        challenge_id=challenge.id,
        user_id=user.id,
        team_id=team_id,
        points=awarded_points,
    )
    db.add(solve)

    try:
        db.flush()
        if challenge.is_dynamic:
            awarded_points = sync_challenge_points(db, challenge)
        if not challenge.is_hidden:
            now = utcnow()
            attempt = (
                db.query(ChallengeAttempt)
                .filter(ChallengeAttempt.challenge_id == challenge.id, ChallengeAttempt.user_id == user.id)
                .first()
            )
            if attempt is None:
                db.add(
                    ChallengeAttempt(
                        challenge_id=challenge.id,
                        user_id=user.id,
                        team_id=team_id,
                        started_at=now,
                        completed_at=now,
                        elapsed_seconds=0,
                    )
                )
            elif attempt.completed_at is None:
                attempt.completed_at = now
                attempt.elapsed_seconds = max(0, int((now - attempt.started_at).total_seconds()))
                if team_id and not attempt.team_id:
                    attempt.team_id = team_id
        db.commit()
    except IntegrityError:
        # Concurrent race condition caught by database unique constraint
        db.rollback()
        return False, "Challenge already solved.", 0

    if current_solve_count == 0:
        solver_name = user.team.name if (config.user_mode == "teams" and user.team) else user.username
        create_event(
            db,
            kind="notification",
            severity="green",
            title=f"FIRST BLOOD // {challenge.title}",
            message=f"{solver_name} captured the first flag for {challenge.title} ({awarded_points} pts).",
        )

    return True, f"Flag accepted! +{awarded_points} pts awarded.", awarded_points
