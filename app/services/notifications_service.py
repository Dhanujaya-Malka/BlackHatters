from typing import Any, Dict, List, Optional

from sqlalchemy import or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import Notification, NotificationRead, User


def create_event(
    db: Session,
    kind: str,
    title: str,
    message: str,
    severity: str = "white",
    target_user_id: Optional[int] = None,
) -> Notification:
    """Create a new alert or notification event."""
    notif = Notification(
        kind=kind if kind in ("alert", "notification") else "notification",
        severity=severity if severity in ("white", "green", "red") else "white",
        title=title.strip()[:150],
        message=message.strip(),
        target_user_id=target_user_id,
        is_active=True,
    )
    db.add(notif)
    db.commit()
    db.refresh(notif)
    return notif


def get_user_items(
    db: Session,
    user: User,
    kind: Optional[str] = None,
    limit: int = 100,
) -> List[Dict[str, Any]]:
    """Return active alerts/notifications visible to this user with per-user read status."""
    query = db.query(Notification).filter(
        Notification.is_active.is_(True),
        or_(Notification.target_user_id.is_(None), Notification.target_user_id == user.id),
    )
    if kind in ("alert", "notification"):
        query = query.filter(Notification.kind == kind)

    items = query.order_by(Notification.created_at.desc(), Notification.id.desc()).limit(limit).all()
    read_ids = {
        r.notification_id
        for r in db.query(NotificationRead.notification_id)
        .filter(NotificationRead.user_id == user.id)
        .all()
    }

    return [
        {
            "id": item.id,
            "kind": item.kind,
            "severity": item.severity,
            "title": item.title,
            "message": item.message,
            "is_personal": item.target_user_id is not None,
            "is_read": item.id in read_ids,
            "created_at": item.created_at,
            "created_at_iso": item.created_at.isoformat() + "Z",
        }
        for item in items
    ]


def get_unread_counts(db: Session, user: User) -> Dict[str, int]:
    """Compute unread counts for both Alerts and Notifications for sidebar badges."""
    items = get_user_items(db, user, kind=None, limit=200)
    alerts_unread = sum(1 for i in items if i["kind"] == "alert" and not i["is_read"])
    notifications_unread = sum(1 for i in items if i["kind"] == "notification" and not i["is_read"])
    return {
        "alerts_unread": alerts_unread,
        "notifications_unread": notifications_unread,
    }


def mark_read_for_user(db: Session, user: User, kind: Optional[str] = None) -> int:
    """Mark all visible items (optionally filtered by kind) as read for this user."""
    items = get_user_items(db, user, kind=kind, limit=200)
    added = 0
    for item in items:
        if not item["is_read"]:
            db.add(NotificationRead(notification_id=item["id"], user_id=user.id))
            added += 1
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
    return added
