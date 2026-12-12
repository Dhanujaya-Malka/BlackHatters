from sqlalchemy import Column, Integer, String, Text, Boolean, DateTime, ForeignKey, UniqueConstraint
from sqlalchemy.orm import relationship
from app.database import Base
from app.models.user import utcnow


class Challenge(Base):
    __tablename__ = "challenges"

    id = Column(Integer, primary_key=True, index=True)
    title = Column(String(150), nullable=False)
    category = Column(String(50), nullable=False, index=True)  # Web, Network, Crypto, Forensics, Misc
    description = Column(Text, nullable=False)

    # Points & Dynamic Scoring
    points = Column(Integer, default=100, nullable=False)
    initial_points = Column(Integer, default=500, nullable=False)
    min_points = Column(Integer, default=100, nullable=False)
    decay = Column(Integer, default=10, nullable=False)
    is_dynamic = Column(Boolean, default=False, nullable=False)

    # Flag validation (server-side only; never serialized to client)
    flag = Column(String(255), nullable=False)
    flag_type = Column(String(20), default="static", nullable=False)  # static, case_insensitive, regex

    # Visibility & AI hints
    is_hidden = Column(Boolean, default=False, nullable=False)
    ai_hint_enabled = Column(Boolean, default=True, nullable=False)
    expires_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=utcnow, nullable=False)

    files = relationship("ChallengeFile", back_populates="challenge", cascade="all, delete-orphan")
    hints = relationship("Hint", back_populates="challenge", cascade="all, delete-orphan", order_by="Hint.order")
    solves = relationship("Solve", back_populates="challenge", cascade="all, delete-orphan")
    submissions = relationship("Submission", back_populates="challenge", cascade="all, delete-orphan")
    ai_hints = relationship("AIHintLog", back_populates="challenge", cascade="all, delete-orphan")
    attempts = relationship("ChallengeAttempt", back_populates="challenge", cascade="all, delete-orphan")


class ChallengeFile(Base):
    __tablename__ = "challenge_files"

    id = Column(Integer, primary_key=True, index=True)
    challenge_id = Column(Integer, ForeignKey("challenges.id", ondelete="CASCADE"), nullable=False)
    filename = Column(String(255), nullable=False)
    original_filename = Column(String(255), nullable=False)
    file_size = Column(Integer, default=0, nullable=False)
    uploaded_at = Column(DateTime, default=utcnow, nullable=False)

    challenge = relationship("Challenge", back_populates="files")


class Hint(Base):
    __tablename__ = "hints"

    id = Column(Integer, primary_key=True, index=True)
    challenge_id = Column(Integer, ForeignKey("challenges.id", ondelete="CASCADE"), nullable=False)
    content = Column(Text, nullable=False)
    cost = Column(Integer, default=0, nullable=False)
    order = Column(Integer, default=1, nullable=False)

    challenge = relationship("Challenge", back_populates="hints")
    unlocks = relationship("HintUnlock", back_populates="hint", cascade="all, delete-orphan")


class ChallengeSubmission(Base):
    """User-submitted challenges awaiting admin review (escrows coins until approved/rejected)."""
    __tablename__ = "challenge_submissions"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    mode = Column(String(20), default="static", nullable=False)  # "static" | "hosted"
    title = Column(String(150), nullable=False)
    category = Column(String(50), nullable=False)
    points = Column(Integer, default=100, nullable=False)
    description = Column(Text, nullable=False)
    connection_info = Column(String(255), nullable=True)
    flag = Column(String(255), nullable=False)
    flag_type = Column(String(20), default="static", nullable=False)
    hints_json = Column(Text, nullable=True)
    status = Column(String(20), default="pending", nullable=False, index=True)  # pending | approved | rejected
    admin_feedback = Column(Text, nullable=True)
    published_challenge_id = Column(Integer, nullable=True)
    created_at = Column(DateTime, default=utcnow, nullable=False)
    reviewed_at = Column(DateTime, nullable=True)

    user = relationship("User")
    files = relationship("ChallengeSubmissionFile", back_populates="submission", cascade="all, delete-orphan")


class ChallengeSubmissionFile(Base):
    """Files attached to a pending/approved user-submitted challenge."""
    __tablename__ = "challenge_submission_files"

    id = Column(Integer, primary_key=True, index=True)
    submission_id = Column(Integer, ForeignKey("challenge_submissions.id", ondelete="CASCADE"), nullable=False)
    filename = Column(String(255), nullable=False)
    original_filename = Column(String(255), nullable=False)
    file_size = Column(Integer, default=0, nullable=False)

    submission = relationship("ChallengeSubmission", back_populates="files")


class HintUnlock(Base):
    __tablename__ = "hint_unlocks"

    id = Column(Integer, primary_key=True, index=True)
    hint_id = Column(Integer, ForeignKey("hints.id", ondelete="CASCADE"), nullable=False)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=True)
    team_id = Column(Integer, ForeignKey("teams.id", ondelete="CASCADE"), nullable=True)
    cost = Column(Integer, default=0, nullable=False)
    unlocked_at = Column(DateTime, default=utcnow, nullable=False)

    hint = relationship("Hint", back_populates="unlocks")
    user = relationship("User", back_populates="hints_unlocked")
    team = relationship("Team", back_populates="hints_unlocked")

    __table_args__ = (
        UniqueConstraint("hint_id", "user_id", name="uq_hint_user"),
        UniqueConstraint("hint_id", "team_id", name="uq_hint_team"),
    )


class UserChallengeExtension(Base):
    """Per-user expiration extension for expired challenges (newcomer grace or admin grant)."""
    __tablename__ = "user_challenge_extensions"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    challenge_id = Column(Integer, ForeignKey("challenges.id", ondelete="CASCADE"), nullable=False, index=True)
    extended_until = Column(DateTime, nullable=False)
    created_at = Column(DateTime, default=utcnow, nullable=False)

    __table_args__ = (
        UniqueConstraint("user_id", "challenge_id", name="uq_user_chal_ext"),
    )


class ChallengeAttempt(Base):
    """Records when a user first opened a challenge and when they solved it (for speed/time tracking)."""
    __tablename__ = "challenge_attempts"

    id = Column(Integer, primary_key=True, index=True)
    challenge_id = Column(Integer, ForeignKey("challenges.id", ondelete="CASCADE"), nullable=False, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    team_id = Column(Integer, ForeignKey("teams.id", ondelete="CASCADE"), nullable=True, index=True)
    started_at = Column(DateTime, default=utcnow, nullable=False)
    completed_at = Column(DateTime, nullable=True)
    elapsed_seconds = Column(Integer, nullable=True)

    challenge = relationship("Challenge", back_populates="attempts")
    user = relationship("User")

    __table_args__ = (
        UniqueConstraint("challenge_id", "user_id", name="uq_attempt_challenge_user"),
    )
