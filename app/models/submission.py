from sqlalchemy import Column, Integer, String, Boolean, DateTime, ForeignKey, UniqueConstraint
from sqlalchemy.orm import relationship
from app.database import Base
from app.models.user import utcnow


class Submission(Base):
    """Audit log for every flag submission attempt (correct and incorrect)."""
    __tablename__ = "submissions"

    id = Column(Integer, primary_key=True, index=True)
    challenge_id = Column(Integer, ForeignKey("challenges.id", ondelete="CASCADE"), nullable=False)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    team_id = Column(Integer, ForeignKey("teams.id", ondelete="CASCADE"), nullable=True)

    submitted_flag = Column(String(255), nullable=False)
    is_correct = Column(Boolean, nullable=False, default=False)
    ip_address = Column(String(45), nullable=True)
    submitted_at = Column(DateTime, default=utcnow, index=True, nullable=False)

    challenge = relationship("Challenge", back_populates="submissions")
    user = relationship("User", back_populates="submissions")
    team = relationship("Team", back_populates="submissions")


class Solve(Base):
    """
    Recorded when a challenge is solved.
    Unique constraints prevent race-condition duplicate awards at database level.
    """
    __tablename__ = "solves"

    id = Column(Integer, primary_key=True, index=True)
    challenge_id = Column(Integer, ForeignKey("challenges.id", ondelete="CASCADE"), nullable=False)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    team_id = Column(Integer, ForeignKey("teams.id", ondelete="CASCADE"), nullable=True)

    points = Column(Integer, nullable=False)
    solved_at = Column(DateTime, default=utcnow, index=True, nullable=False)

    challenge = relationship("Challenge", back_populates="solves")
    user = relationship("User", back_populates="solves")
    team = relationship("Team", back_populates="solves")

    __table_args__ = (
        UniqueConstraint("challenge_id", "user_id", name="uq_solve_challenge_user"),
        UniqueConstraint("challenge_id", "team_id", name="uq_solve_challenge_team"),
    )
