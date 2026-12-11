from datetime import datetime, timezone
from sqlalchemy import Column, Integer, String, Boolean, DateTime, ForeignKey, Text
from sqlalchemy.orm import relationship
from app.database import Base


def utcnow() -> datetime:
    """Return timezone-naive UTC datetime compatible with SQLite and PostgreSQL."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


class Team(Base):
    __tablename__ = "teams"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(100), unique=True, index=True, nullable=False)
    invite_code = Column(String(64), unique=True, nullable=False)
    is_banned = Column(Boolean, default=False, nullable=False)
    created_at = Column(DateTime, default=utcnow, nullable=False)

    members = relationship("User", back_populates="team")
    solves = relationship("Solve", back_populates="team", cascade="all, delete-orphan")
    submissions = relationship("Submission", back_populates="team", cascade="all, delete-orphan")
    hints_unlocked = relationship("HintUnlock", back_populates="team", cascade="all, delete-orphan")
    ai_hints = relationship("AIHintLog", back_populates="team", cascade="all, delete-orphan")


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    username = Column(String(50), unique=True, index=True, nullable=False)
    email = Column(String(120), unique=True, index=True, nullable=False)
    password_hash = Column(String(255), nullable=False)
    role = Column(String(20), default="user", nullable=False)  # "user" or "admin"
    is_verified = Column(Boolean, default=False, nullable=False)
    is_banned = Column(Boolean, default=False, nullable=False)
    suspended_until = Column(DateTime, nullable=True)
    suspension_reason = Column(Text, nullable=True)
    suspension_days = Column(Integer, nullable=True)
    grace_until = Column(DateTime, nullable=True)
    must_change_password = Column(Boolean, default=False, nullable=False)
    avatar_url = Column(String(255), nullable=True)
    banner_url = Column(String(255), nullable=True)
    created_at = Column(DateTime, default=utcnow, nullable=False)

    team_id = Column(Integer, ForeignKey("teams.id", ondelete="SET NULL"), nullable=True)

    team = relationship("Team", back_populates="members")
    solves = relationship("Solve", back_populates="user", cascade="all, delete-orphan")
    submissions = relationship("Submission", back_populates="user", cascade="all, delete-orphan")
    hints_unlocked = relationship("HintUnlock", back_populates="user", cascade="all, delete-orphan")
    ai_hints = relationship("AIHintLog", back_populates="user", cascade="all, delete-orphan")
    login_logs = relationship("LoginLog", back_populates="user", cascade="all, delete-orphan")


class LoginLog(Base):
    """Audit trail of login attempts (IP, timestamp, success/failure; never stores passwords)."""
    __tablename__ = "login_logs"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=True)
    identifier = Column(String(120), nullable=False)
    success = Column(Boolean, default=False, nullable=False)
    ip_address = Column(String(45), nullable=True)
    user_agent = Column(String(255), nullable=True)
    created_at = Column(DateTime, default=utcnow, index=True, nullable=False)

    user = relationship("User", back_populates="login_logs")


class UserSession(Base):
    """Tracks active JWT sessions (jti) for concurrent multi-device detection."""
    __tablename__ = "user_sessions"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    jti = Column(String(64), unique=True, index=True, nullable=False)
    ip_address = Column(String(45), nullable=True)
    user_agent = Column(String(255), nullable=True)
    is_active = Column(Boolean, default=True, nullable=False)
    created_at = Column(DateTime, default=utcnow, nullable=False)
    last_seen_at = Column(DateTime, default=utcnow, index=True, nullable=False)

    user = relationship("User")


class ThreatEvent(Base):
    """Records detected security threats, AI-agent/bot activity, concurrent sessions, and rule violations."""
    __tablename__ = "threat_events"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    threat_type = Column(String(50), nullable=False, index=True)  # CONCURRENT_SESSION, AI_AGENT_OR_BOT, BRUTE_FORCE, ADMIN_PROBE, RULE_VIOLATION
    severity = Column(String(20), default="red", nullable=False)  # red | white
    title = Column(String(150), nullable=False)
    details = Column(String(500), nullable=False)
    ip_address = Column(String(45), nullable=True)
    user_agent = Column(String(255), nullable=True)
    is_resolved = Column(Boolean, default=False, nullable=False)
    created_at = Column(DateTime, default=utcnow, index=True, nullable=False)

    user = relationship("User")


class SuspensionAppeal(Base):
    """Appeals / unban requests submitted by suspended operators (visible to Admins only)."""
    __tablename__ = "suspension_appeals"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    username = Column(String(50), nullable=False)
    email = Column(String(120), nullable=False)
    message = Column(Text, nullable=False)
    status = Column(String(20), default="pending", nullable=False, index=True)  # pending | approved | dismissed
    admin_note = Column(Text, nullable=True)
    created_at = Column(DateTime, default=utcnow, nullable=False)
    reviewed_at = Column(DateTime, nullable=True)

    user = relationship("User")
