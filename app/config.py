from typing import Optional
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")
    APP_NAME: str = "BlackHatters CTF"
    DEBUG: bool = False
    SECRET_KEY: str = "change-me-in-production-use-64-hex-chars"
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 1440  # 24 hours
    COOKIE_NAME: str = "bh_session"
    CSRF_COOKIE_NAME: str = "bh_csrf"
    COOKIE_SECURE: bool = False

    # Hidden Login Path (stealth portal)
    HIDDEN_LOGIN_PATH: str = "/gate"

    # Database URL: SQLite default for local dev, PostgreSQL ready
    DATABASE_URL: str = "sqlite:///./blackhatters_ctf.db"

    # CTF Mode: 'users' or 'teams'
    CTF_MODE: str = "users"

    # Rate Limiting
    RATELIMIT_FLAG_SUBMIT: str = "5/minute"
    RATELIMIT_LOGIN: str = "5/minute"
    RATELIMIT_AI_HINT: str = "10/minute"

    # File Uploads & Background Music
    UPLOAD_DIR: str = "./uploads"
    MUSIC_DIR: str = "./music"
    MAX_UPLOAD_SIZE_MB: int = 25
    ALLOWED_UPLOAD_EXTENSIONS: str = (
        ".txt,.md,.py,.c,.cpp,.h,.js,.html,.json,.csv,.xml,.yaml,.yml,"
        ".zip,.tar,.gz,.tgz,.7z,.pcap,.pcapng,.cap,.png,.jpg,.jpeg,.gif,"
        ".wav,.mp3,.pdf,.bin,.elf,.raw,.img,.log"
    )

    # Optional AI Hint Assistant (Anthropic Claude API)
    ANTHROPIC_API_KEY: Optional[str] = None
    ANTHROPIC_MODEL: str = "claude-sonnet-4-20250514"

    # Optional SMTP settings for suspension / notification emails
    SMTP_HOST: Optional[str] = None
    SMTP_PORT: int = 587
    SMTP_USER: Optional[str] = None
    SMTP_PASSWORD: Optional[str] = None
    SMTP_FROM: Optional[str] = None
    SMTP_USE_TLS: bool = True


settings = Settings()
