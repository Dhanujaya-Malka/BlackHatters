import logging
import smtplib
from datetime import datetime
from email.message import EmailMessage
from typing import Optional

from app.config import settings

logger = logging.getLogger("blackhatters.email")


def format_suspension_message(
    username: str,
    days: Optional[int],
    until_dt: Optional[datetime],
    reason: str,
) -> str:
    """Format the official Team BlackHatters suspension notice using the admin's reason."""
    clean_reason = (reason or "").strip() or "Violation of platform fair-play rules."
    if days and days > 0 and until_dt:
        full_date = until_dt.strftime("%A, %d %B %Y").replace(" 0", " ")
        short_date = until_dt.strftime("%d %B").lstrip("0")
        day_word = "day" if days == 1 else "days"
        return (
            f"Hi {username},\n\n"
            f"Thanks for joining BlackHatters and for the energy you brought. I have to let you know that your account is suspended for {days} {day_word}, until {full_date}.\n\n"
            f"The reason: {clean_reason}\n\n"
            f"This is not a permanent ban. Your account will be restored on {short_date} and your points will return to the scoreboard. If you are an experienced player, we would love to have you help other members, so please talk to us about becoming a challenge author or mentor.\n\n"
            f"If you think this is a mistake, message me and we can talk about it.\n\n"
            f"Thanks for understanding,\n"
            f"Team BlackHatters"
        )

    return (
        f"Hi {username},\n\n"
        f"Your BlackHatters account has been suspended.\n\n"
        f"The reason: {clean_reason}\n\n"
        f"If you think this is a mistake, message Team BlackHatters and we can talk about it.\n\n"
        f"Thanks for understanding,\n"
        f"Team BlackHatters"
    )


def send_suspension_email(to_email: str, username: str, body: str) -> bool:
    """Send a suspension notification email if SMTP settings are configured."""
    if not settings.SMTP_HOST or not settings.SMTP_USER or not settings.SMTP_PASSWORD:
        logger.info("SMTP not configured; skipping email to %s (%s)", username, to_email)
        return False

    msg = EmailMessage()
    msg["Subject"] = "BlackHatters Account Suspension Notice"
    msg["From"] = settings.SMTP_FROM or settings.SMTP_USER
    msg["To"] = to_email
    msg.set_content(body)

    try:
        if settings.SMTP_PORT == 465:
            with smtplib.SMTP_SSL(settings.SMTP_HOST, settings.SMTP_PORT, timeout=10) as smtp:
                smtp.login(settings.SMTP_USER, settings.SMTP_PASSWORD)
                smtp.send_message(msg)
        else:
            with smtplib.SMTP(settings.SMTP_HOST, settings.SMTP_PORT, timeout=10) as smtp:
                if settings.SMTP_USE_TLS:
                    smtp.starttls()
                smtp.login(settings.SMTP_USER, settings.SMTP_PASSWORD)
                smtp.send_message(msg)
        return True
    except Exception as exc:
        logger.warning("Failed to send suspension email to %s: %s", to_email, exc)
        return False
