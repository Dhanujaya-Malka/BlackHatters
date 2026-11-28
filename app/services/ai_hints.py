import asyncio
from collections import defaultdict
from typing import Optional

import httpx
from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.config import settings
from app.models import AIHintLog, CTFConfig, Challenge, User
from app.services.scoring import get_entity_score

# Per-user async locks prevent concurrent TOCTOU requests from bypassing AI hint limits/balance
_user_ai_locks: dict[int, asyncio.Lock] = defaultdict(asyncio.Lock)


SYSTEM_PROMPT = (
    "You are the BlackHatters CTF Mentor Assistant helping university cybersecurity students practice. "
    "Give concise, helpful conceptual nudges or debugging directions based ONLY on the challenge description "
    "and the student's question. NEVER reveal a full exploit, complete working solution script, or any flag "
    "(e.g., BH{...}). Encourage analytical thinking in 2-4 crisp sentences."
)


async def call_anthropic_api(system_prompt: str, user_message: str) -> str:
    """Call Anthropic Messages API purely from the backend using env var API key."""
    if not settings.ANTHROPIC_API_KEY:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="AI Hint Assistant is not configured on this server (missing ANTHROPIC_API_KEY).",
        )

    headers = {
        "x-api-key": settings.ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
    }
    payload = {
        "model": settings.ANTHROPIC_MODEL,
        "max_tokens": 260,
        "system": system_prompt,
        "messages": [
            {"role": "user", "content": user_message},
        ],
    }

    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.post(
            "https://api.anthropic.com/v1/messages",
            headers=headers,
            json=payload,
        )

    if resp.status_code != 200:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="AI mentor service is temporarily unavailable.",
        )

    data = resp.json()
    blocks = data.get("content", [])
    texts = [b.get("text", "") for b in blocks if b.get("type") == "text"]
    answer = "\n".join(t for t in texts if t).strip()
    return answer or "Think carefully about the challenge category, inputs, and edge cases."


def redact_if_flag_leaked(text: str, challenge_flag: str) -> str:
    """Defense-in-depth: redact flag string if it ever appears in AI output."""
    cleaned_flag = (challenge_flag or "").strip()
    if cleaned_flag and len(cleaned_flag) >= 4 and cleaned_flag.lower() in text.lower():
        return "[REDACTED BY SECURITY POLICY] Focus on inspecting the input behavior and protocol fundamentals."
    return text


async def request_ai_hint(
    db: Session,
    user: User,
    challenge: Challenge,
    user_question: str,
    config: CTFConfig,
) -> AIHintLog:
    """
    Validate permissions, per-user limits, and point balance, call Anthropic API,
    record AIHintLog, and deduct points (serialized per user to prevent TOCTOU bypass).
    """
    lock = _user_ai_locks[user.id]
    async with lock:
        if not config.ai_hints_enabled or not challenge.ai_hint_enabled:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="AI Hint Assistant is disabled for this challenge.",
            )

        if challenge.is_hidden and user.role != "admin":
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Challenge not found.")

        prompt_text = user_question.strip()
        if not prompt_text or len(prompt_text) > 500:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Question must be between 1 and 500 characters.",
            )

        team_id: Optional[int] = None
        if config.user_mode == "teams":
            if not user.team_id:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Join or create a team before using AI hints.",
                )
            team_id = user.team_id

        used_count = (
            db.query(AIHintLog)
            .filter(AIHintLog.challenge_id == challenge.id, AIHintLog.user_id == user.id)
            .count()
        )
        if used_count >= config.ai_hint_limit_per_user:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=f"AI hint limit reached ({config.ai_hint_limit_per_user} requests per user on this challenge).",
            )

        cost = max(0, config.ai_hint_cost)
        if cost > 0:
            current_score = get_entity_score(db, user, config)
            if current_score < cost:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Insufficient points for AI hint (requires {cost} pts, you have {current_score} pts).",
                )

        # Note: challenge.flag is intentionally NEVER included in the AI prompt.
        context_prompt = (
            f"Challenge Title: {challenge.title}\n"
            f"Category: {challenge.category}\n"
            f"Description:\n{challenge.description}\n\n"
            f"Student Question:\n{prompt_text}"
        )

        raw_reply = await call_anthropic_api(SYSTEM_PROMPT, context_prompt)
        safe_reply = redact_if_flag_leaked(raw_reply, challenge.flag)

        log = AIHintLog(
            challenge_id=challenge.id,
            user_id=user.id,
            team_id=team_id,
            user_prompt=prompt_text,
            ai_response=safe_reply,
            cost=cost,
        )
        db.add(log)
        db.commit()
        db.refresh(log)
        return log
