from fastapi import Request
from slowapi import Limiter
from slowapi.util import get_remote_address

from app.config import settings
from app.services.security import decode_access_token


def get_client_ip(request: Request) -> str:
    """Return remote client IP (only trusts direct peer on private Tailscale network)."""
    return get_remote_address(request) or "127.0.0.1"


def get_user_or_ip_key(request: Request) -> str:
    """Rate limit key combining authenticated user ID (when available) with client IP."""
    token = request.cookies.get(settings.COOKIE_NAME)
    if token:
        payload = decode_access_token(token)
        if payload and payload.get("sub"):
            return f"user:{payload['sub']}:{get_client_ip(request)}"
    return f"ip:{get_client_ip(request)}"


limiter = Limiter(key_func=get_client_ip)
