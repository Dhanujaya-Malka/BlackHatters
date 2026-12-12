from sqlalchemy import Column, Integer, String, Boolean, DateTime, Text, ForeignKey, UniqueConstraint
from sqlalchemy.orm import relationship
from app.database import Base
from app.models.user import utcnow


class CTFConfig(Base):
    """Singleton configuration row for CTF timer, scoreboard freeze, mode, and AI hint limits."""
    __tablename__ = "ctf_config"

    id = Column(Integer, primary_key=True, default=1)
    title = Column(String(100), default="BlackHatters CTF", nullable=False)
    user_mode = Column(String(20), default="users", nullable=False)  # "users" or "teams"

    start_time = Column(DateTime, nullable=True)
    end_time = Column(DateTime, nullable=True)
    is_paused = Column(Boolean, default=False, nullable=False)
    is_frozen = Column(Boolean, default=False, nullable=False)
    frozen_at = Column(DateTime, nullable=True)

    ai_hints_enabled = Column(Boolean, default=False, nullable=False)
    ai_hint_cost = Column(Integer, default=5, nullable=False)
    ai_hint_limit_per_user = Column(Integer, default=5, nullable=False)
    ctf_rules = Column(Text, nullable=True)

    # 45-day (1 month 15 days) Scoreboard Season cycle (Profile keeps lifetime points)
    season_number = Column(Integer, default=1, nullable=False)
    season_started_at = Column(DateTime, default=utcnow, nullable=True)
    season_duration_days = Column(Integer, default=45, nullable=False)

    # Restrict challenges to Kali/desktop Linux browsers only
    require_kali_for_challenges = Column(Boolean, default=True, nullable=False)


class AIHintLog(Base):
    """Tracks AI hint requests, costs, and model responses per user and challenge."""
    __tablename__ = "ai_hint_logs"

    id = Column(Integer, primary_key=True, index=True)
    challenge_id = Column(Integer, ForeignKey("challenges.id", ondelete="CASCADE"), nullable=False)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    team_id = Column(Integer, ForeignKey("teams.id", ondelete="CASCADE"), nullable=True)

    user_prompt = Column(Text, nullable=False)
    ai_response = Column(Text, nullable=False)
    cost = Column(Integer, default=5, nullable=False)
    created_at = Column(DateTime, default=utcnow, nullable=False)

    challenge = relationship("Challenge", back_populates="ai_hints")
    user = relationship("User", back_populates="ai_hints")
    team = relationship("Team", back_populates="ai_hints")


class UpcomingEvent(Base):
    """Upcoming CTF events displayed on the Alerts page and managed in Admin."""
    __tablename__ = "upcoming_events"

    id = Column(Integer, primary_key=True, index=True)
    title = Column(String(150), nullable=False)
    description = Column(Text, nullable=False)
    badge_text = Column(String(100), default="Hosted by Black Hatters", nullable=False)
    is_hosted = Column(Boolean, default=True, nullable=False)
    event_date_label = Column(String(100), default="Dec 20, 2026 · 19:00 UTC", nullable=False)
    countdown_iso = Column(String(40), default="2026-12-20T19:00:00", nullable=False)
    image_url = Column(String(255), nullable=True)
    total_spots = Column(Integer, default=60, nullable=False)
    filled_spots = Column(Integer, default=0, nullable=False)
    team_slots_json = Column(Text, nullable=True)
    allow_registration = Column(Boolean, default=True, nullable=False)
    entry_fee_lkr = Column(Integer, default=0, nullable=False)
    min_players = Column(Integer, default=0, nullable=False)
    registration_note = Column(Text, nullable=True)
    created_at = Column(DateTime, default=utcnow, nullable=False)

    registrations = relationship("EventRegistration", back_populates="event", cascade="all, delete-orphan")


class EventRegistration(Base):
    """Persists player registrations for upcoming CTF events."""
    __tablename__ = "event_registrations"

    id = Column(Integer, primary_key=True, index=True)
    event_id = Column(Integer, ForeignKey("upcoming_events.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    created_at = Column(DateTime, default=utcnow, nullable=False)

    event = relationship("UpcomingEvent", back_populates="registrations")
    user = relationship("User")

    __table_args__ = (
        UniqueConstraint("event_id", "user_id", name="uq_event_reg_user"),
    )
