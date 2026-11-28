from sqlalchemy import Column, Integer, String, Text, Boolean, DateTime, ForeignKey, UniqueConstraint
from sqlalchemy.orm import relationship
from app.database import Base
from app.models.user import utcnow


class Notification(Base):
    """
    Stores both high-priority system Alerts (kind='alert') and
    general CTF announcements / activity feed items (kind='notification').
    """
    __tablename__ = "notifications"

    id = Column(Integer, primary_key=True, index=True)
    kind = Column(String(20), default="notification", nullable=False, index=True)  # "alert" | "notification"
    severity = Column(String(20), default="white", nullable=False)  # "white" | "green" | "red"
    title = Column(String(150), nullable=False)
    message = Column(Text, nullable=False)
    target_user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=True)
    is_active = Column(Boolean, default=True, nullable=False)
    created_at = Column(DateTime, default=utcnow, index=True, nullable=False)

    target_user = relationship("User")
    reads = relationship("NotificationRead", back_populates="notification", cascade="all, delete-orphan")


class NotificationRead(Base):
    """Tracks read state per user so unread badge counts stay accurate."""
    __tablename__ = "notification_reads"

    id = Column(Integer, primary_key=True, index=True)
    notification_id = Column(Integer, ForeignKey("notifications.id", ondelete="CASCADE"), nullable=False)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    read_at = Column(DateTime, default=utcnow, nullable=False)

    notification = relationship("Notification", back_populates="reads")
    user = relationship("User")

    __table_args__ = (
        UniqueConstraint("notification_id", "user_id", name="uq_notif_read_user"),
    )
