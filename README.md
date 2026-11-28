# BlackHatters CTF Platform

Custom Capture The Flag (CTF) platform engineered for the **BlackHatters Cybersecurity** team's university practice events over a private Tailscale network.

---

## Key Capabilities & Security Architecture

### Stealth & Public Landing UI
- Public root `/` renders the **BlackHatters Cybersecurity** showcase (boot terminal, 3D interactive cyber sphere, scroll-parallax gallery, 3D tilt cards, ASCII console) with **zero public Login, Register, Challenge, or Scoreboard links**.
- Unauthenticated requests to `/challenges`, `/scoreboard`, `/profile`, or `/admin` return stealth `404` HTML pages.
- **Hidden Access Gate (`/gate`):** Triggered via:
  1. Typing `login` (or `gate`, `auth`, `ctf`) inside the Interactive Terminal (`/#terminal`)
  2. Pressing `Ctrl + Shift + L`
  3. Triple-clicking the hexagon logo in the navbar (or double-clicking the `System Active` badge)
  4. Navigating directly to `HIDDEN_LOGIN_PATH` (`/gate` by default in `.env`)

### Full Feature Set (Unlocked After Login)
- **Authentication & Modes:** Bcrypt password hashing, HttpOnly + SameSite=Lax JWT cookies, HMAC-signed Double-Submit CSRF protection, configurable individual `users` vs `teams` mode with team invite codes.
- **Challenge Arena (`/challenges`):** Grouped by category (`Web`, `Network`, `Crypto`, `Forensics`, `Misc`), server-side flag checking (`static`, `case_insensitive`, `regex` with ReDoS guard), safe file attachments, and atomic unique-constraint solve locks preventing race conditions.
- **Live Scoreboard (`/scoreboard`):** Real-time updates via Server-Sent Events (SSE + polling fallback), canvas rank-over-time progression chart, earlier-last-solve tie-breaking, and admin freeze checkpoints.
- **Hints & Dynamic Scoring:** Parabolic decay scoring from `initial_points` down to `min_points`, plus one-time unlockable hints deducting points cleanly.
- **Admin Command Center (`/admin`):** Server-side `admin` role enforcement, challenge CRUD + hide/unhide, file uploads/deletes, hint management, user ban/role/password-reset, submission audit logs, CTF timer/pause/freeze controls, AI hint config, and CSV formula-safe export.
- **Optional AI Hint Assistant:** Backend-only Anthropic API integration (`ANTHROPIC_API_KEY` env var); challenge flags are never included in AI prompts and outputs are filtered for accidental leakage.

---

## Project Structure

```text
BlackHatters/
├── app/
│   ├── models/             # SQLAlchemy ORM schema (10 tables)
│   ├── routers/            # auth (/gate), challenges, scoreboard, admin
│   ├── services/           # security, rate_limit, scoring, flag_checker, file_service, ai_hints
│   ├── static/
│   │   ├── css/cyber.css
│   │   ├── js/             # core.js, landing.js, ascii-portrait.js, gate.js, challenges.js, scoreboard.js, profile.js, admin.js
│   │   └── img/
│   ├── templates/          # base.html, index.html, gate.html, challenges.html, scoreboard.html, profile.html, admin.html, 404.html
│   ├── config.py
│   ├── database.py
│   └── main.py
├── tests/
│   └── test_platform.py    # 10 automated security, scoring & race-condition tests
├── Dockerfile
├── docker-compose.yml
├── DEPLOYMENT.md
├── SECURITY_REVIEW.md
├── init_db.py
├── requirements.txt
└── requirements-prod.txt
```

---

## Quick Local Start

```powershell
pip install -r requirements.txt
python init_db.py
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Run automated tests:
```powershell
python -m pytest -v
```

See [DEPLOYMENT.md](DEPLOYMENT.md) for Docker Compose & Tailscale production setup, and [SECURITY_REVIEW.md](SECURITY_REVIEW.md) for the full code security audit.
