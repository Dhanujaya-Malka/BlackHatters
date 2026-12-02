from datetime import timedelta
from typing import Optional

from sqlalchemy.orm import Session

from app.models import ThreatEvent, User, UserSession, utcnow
from app.services.notifications_service import create_event

BOT_OR_AI_SIGNATURES = (
    "python-requests",
    "python-urllib",
    "aiohttp",
    "httpx",
    "curl/",
    "wget/",
    "playwright",
    "puppeteer",
    "selenium",
    "headlesschrome",
    "phantomjs",
    "scrapy",
    "sqlmap",
    "nikto",
    "gobuster",
    "ffuf",
    "nuclei",
    "dirsearch",
    "burpsuite",
    "postmanruntime",
    "openai",
    "anthropic",
    "langchain",
    "browser-use",
    "autogpt",
    "claude-agent",
    "chatgpt-user",
    "gptbot",
)

DEFAULT_CTF_RULES = """1. SINGLE ACCOUNT INTEGRITY :: Each operator must use only their own registered account. Simultaneous logins on the same account from two devices or IPs trigger automated Threat Alerts and risk immediate suspension.
2. NO AI AGENTS OR AUTOMATED SCANNERS :: Operating autonomous AI browser agents, curl/Python brute-force scripts, or vulnerability scanners (sqlmap, ffuf, nuclei, gobuster) against the CTF platform itself is strictly forbidden.
3. NO FLAG BRUTE-FORCING :: Rapid repeated flag submissions are rate-limited (5/min) and flagged as brute-force threats.
4. TARGET SCOPE ONLY :: Attack only the designated CTF challenge endpoints. Probing /admin, scoreboard internals, or other students' machines is a rule violation.
5. NO FLAG SHARING OR SABOTAGE :: Sharing flags across competing players/teams or disrupting shared labs results in disqualification."""


def detect_bot_or_ai_ua(user_agent: Optional[str]) -> Optional[str]:
    """Return matched automation/AI-agent signature if User-Agent looks non-human, else None."""
    ua = (user_agent or "").strip().lower()
    if not ua:
        return "empty-user-agent"
    for sig in BOT_OR_AI_SIGNATURES:
        if sig in ua:
            return sig
    return None


def is_kali_browser(user_agent: Optional[str]) -> bool:
    """Return True if User-Agent indicates a Kali / desktop Linux browser."""
    ua = (user_agent or "").strip().lower()
    if not ua:
        return False
    if "kali" in ua:
        return True
    if "linux" in ua and not any(
        non_desktop in ua
        for non_desktop in ("windows", "macintosh", "mac os", "android", "iphone", "ipad", "cros")
    ):
        return True
    return False


def record_threat(
    db: Session,
    threat_type: str,
    title: str,
    details: str,
    user: Optional[User] = None,
    ip_address: Optional[str] = None,
    user_agent: Optional[str] = None,
    dedup_minutes: int = 2,
) -> Optional[ThreatEvent]:
    """
    Record a security ThreatEvent (deduplicated within dedup_minutes) and
    dispatch a Red Security Alert to admins and the affected user.
    """
    cutoff = utcnow() - timedelta(minutes=dedup_minutes)
    q = db.query(ThreatEvent).filter(
        ThreatEvent.threat_type == threat_type,
        ThreatEvent.created_at >= cutoff,
    )
    if user:
        q = q.filter(ThreatEvent.user_id == user.id)
    elif ip_address:
        q = q.filter(ThreatEvent.ip_address == ip_address)

    if q.first():
        return None

    evt = ThreatEvent(
        user_id=user.id if user else None,
        threat_type=threat_type,
        severity="red",
        title=title[:150],
        details=details[:500],
        ip_address=ip_address,
        user_agent=(user_agent or "")[:255],
    )
    db.add(evt)
    db.commit()
    db.refresh(evt)

    # Notify affected user directly (if known) + notify all admins
    if user:
        create_event(
            db,
            kind="alert",
            severity="red",
            title=f"WARNING // {title}",
            message=details,
            target_user_id=user.id,
        )
    admins = db.query(User).filter(User.role == "admin", User.is_banned.is_(False)).all()
    for adm in admins:
        if user and adm.id == user.id:
            continue
        create_event(
            db,
            kind="alert",
            severity="red",
            title=f"THREAT // {title}",
            message=details,
            target_user_id=adm.id,
        )

    return evt


def register_session_on_login(
    db: Session,
    user: User,
    jti: str,
    ip_address: Optional[str],
    user_agent: Optional[str],
) -> Optional[ThreatEvent]:
    """
    Record a newly issued JWT session (jti) and check if the same account already
    has an active session from another IP or browser/device.
    """
    now = utcnow()
    active_window = now - timedelta(minutes=30)
    ua_clean = (user_agent or "")[:255]

    other_active = (
        db.query(UserSession)
        .filter(
            UserSession.user_id == user.id,
            UserSession.is_active.is_(True),
            UserSession.jti != jti,
            UserSession.last_seen_at >= active_window,
        )
        .order_by(UserSession.last_seen_at.desc())
        .all()
    )

    threat_evt = None
    for sess in other_active:
        if sess.ip_address != ip_address or sess.user_agent != ua_clean:
            threat_evt = record_threat(
                db,
                threat_type="CONCURRENT_SESSION",
                title="CONCURRENT LOGIN ON SAME ACCOUNT",
                details=(
                    f"Operator '{user.username}' authenticated from {ip_address or 'unknown'} "
                    f"while another active session exists from {sess.ip_address or 'unknown'}."
                ),
                user=user,
                ip_address=ip_address,
                user_agent=ua_clean,
                dedup_minutes=2,
            )
            break

    # Single active session lock: sign out any previous sessions on other browsers/devices
    db.query(UserSession).filter(
        UserSession.user_id == user.id,
        UserSession.is_active.is_(True),
        UserSession.jti != jti,
    ).update({"is_active": False})

    db.add(
        UserSession(
            user_id=user.id,
            jti=jti,
            ip_address=ip_address,
            user_agent=ua_clean,
            is_active=True,
            last_seen_at=now,
        )
    )
    db.commit()
    return threat_evt


def touch_session_and_check_concurrent(
    db: Session,
    user: User,
    jti: str,
    ip_address: Optional[str],
    user_agent: Optional[str],
) -> None:
    """
    Update session heartbeat and detect if two distinct active sessions on the same
    account are simultaneously sending requests from different IPs/devices.
    """
    now = utcnow()
    ua_clean = (user_agent or "")[:255]
    cur = db.query(UserSession).filter(UserSession.jti == jti).first()
    if cur:
        if not cur.is_active:
            return
        if (now - cur.last_seen_at).total_seconds() >= 12:
            cur.last_seen_at = now
            db.commit()
    else:
        db.add(
            UserSession(
                user_id=user.id,
                jti=jti,
                ip_address=ip_address,
                user_agent=ua_clean,
                is_active=True,
                last_seen_at=now,
            )
        )
        db.commit()

    simultaneous_window = now - timedelta(minutes=5)
    dual = (
        db.query(UserSession)
        .filter(
            UserSession.user_id == user.id,
            UserSession.is_active.is_(True),
            UserSession.jti != jti,
            UserSession.last_seen_at >= simultaneous_window,
        )
        .all()
    )
    for other in dual:
        if other.ip_address != ip_address or other.user_agent != ua_clean:
            record_threat(
                db,
                threat_type="CONCURRENT_SESSION",
                title="SIMULTANEOUS MULTI-DEVICE ACTIVITY",
                details=(
                    f"Dual concurrent sessions detected on account '{user.username}' "
                    f"({ip_address or 'unknown'} & {other.ip_address or 'unknown'})."
                ),
                user=user,
                ip_address=ip_address,
                user_agent=ua_clean,
                dedup_minutes=3,
            )
            break


def deactivate_session(db: Session, jti: Optional[str]) -> None:
    """Mark a JWT session inactive on logout."""
    if not jti:
        return
    sess = db.query(UserSession).filter(UserSession.jti == jti).first()
    if sess:
        sess.is_active = False
        db.commit()
