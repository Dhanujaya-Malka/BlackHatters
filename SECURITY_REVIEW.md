# BlackHatters CTF Platform — Application Security Self-Review

Because CTF participants routinely probe the platform itself, every layer of the codebase was reviewed against common attack classes. Below are the threat vectors analyzed, vulnerabilities identified during development, and exact fixes applied in the code.

---

## 1. Flag Exposure & Client Leakage
- **Risk:** Returning the `flag` or `flag_type` field in challenge serialization, templates, or HTML source comments would allow players to inspect network responses or DOM to read flags.
- **Mitigation Verified:**
  - `Challenge` records are mapped manually in `app/routers/challenges.py` (`get_challenge_detail`, `challenges_page`), omitting `flag` and `flag_type` completely.
  - Flag verification (`verify_flag` in `app/services/flag_checker.py`) runs exclusively on the backend using constant-time `hmac.compare_digest`.
  - No flags are placed inside HTML comments or public JS files.

## 2. Concurrent Race Conditions (Double Scoring / Double Hint Purchases)
- **Risk:** Firing simultaneous `POST /api/challenges/{id}/submit` or `POST /api/hints/{id}/unlock` requests before the first transaction commits could award points twice or deduct hint costs inconsistently.
- **Fixes Applied:**
  - `Solve` table enforces `UniqueConstraint("challenge_id", "user_id")` and `UniqueConstraint("challenge_id", "team_id")` (`app/models/submission.py`).
  - `HintUnlock` table enforces `UniqueConstraint("hint_id", "user_id")` and `UniqueConstraint("hint_id", "team_id")` (`app/models/challenge.py`).
  - `process_flag_submission` and `unlock_hint` catch `sqlalchemy.exc.IntegrityError`, roll back cleanly, and reject duplicate awards.
  - **Self-Review Fix #1 (AI Hint TOCTOU):** During code review of `app/services/ai_hints.py`, concurrent requests to `/api/challenges/{id}/ai-hint` could pass `used_count >= limit` while waiting for the Anthropic API HTTP response. Added per-user `asyncio.Lock` serialization (`_user_ai_locks[user.id]`) so limit and point-balance checks are atomic per user.

## 3. Brute-Force & Rate-Limit Bypass
- **Risk:** Automated scripts guessing flags or brute-forcing credentials.
- **Fixes Applied:**
  - Login and registration (`POST /api/auth/login`, `POST /api/auth/register`) are rate-limited via `slowapi` (`settings.RATELIMIT_LOGIN`, default `5/minute` per IP).
  - Flag submission (`POST /api/challenges/{id}/submit`) is rate-limited (`settings.RATELIMIT_FLAG_SUBMIT`, default `5/minute` keyed by authenticated user ID + client IP via `get_user_or_ip_key`).
  - **Self-Review Fix #2 (Timing Username Enumeration):** In `app/routers/auth.py`, failed lookups for unknown usernames previously skipped `bcrypt.checkpw`, creating a ~200 ms timing side-channel. Added a dummy `verify_password(payload.password, DUMMY_BCRYPT_HASH)` check when the user record does not exist.

## 4. Cross-Site Scripting (XSS) & Content Security Policy (CSP)
- **Risk:** Stored XSS in challenge titles, descriptions, team names, usernames, or AI responses; reflected XSS in error pages.
- **Fixes Applied:**
  - Strict CSP header attached in `app/main.py` (`script-src 'self'` with **no `'unsafe-inline'`** and **no `'unsafe-eval'`**; `object-src 'none'`; `frame-ancestors 'none'`).
  - All inline `<script>` tags and inline `onclick` attributes were eliminated across templates; JSON seed data uses `<script type="application/json">` with Jinja2 `| tojson`.
  - Audited `app/static/js/*.js` — dynamic DOM writes strictly use `.textContent` (`.innerHTML` is used solely as `= ""` to clear containers).

## 5. Cross-Site Request Forgery (CSRF)
- **Risk:** Malicious sites triggering authenticated actions (flag submission, admin challenge deletion, password reset, logout).
- **Fixes Applied:**
  - Session JWT cookie uses `HttpOnly=True`, `SameSite=Lax`.
  - HMAC-signed Double-Submit CSRF verification (`enforce_csrf` in `app/services/security.py`) enforced on every `POST`, `PUT`, and `DELETE` route, including logout (`POST /api/auth/logout` instead of GET).

## 6. Broken Access Control & Stealth Route Enumeration
- **Risk:** Standard users accessing `/admin` or `/api/admin/*` directly, or unauthenticated visitors discovering CTF routes before logging in.
- **Fixes Applied:**
  - Server-side `require_admin_page` and `require_admin_api` dependencies (`app/dependencies.py`) strictly verify `user.role == "admin"` on every admin endpoint (returning `403 Forbidden`).
  - Unauthenticated requests to `/challenges`, `/scoreboard`, `/profile`, `/admin` return stealth `404` HTML (`require_user_page`), while `/api/*` endpoints return `401 Unauthorized`.
  - Login is omitted from the public landing page and isolated behind `HIDDEN_LOGIN_PATH` (`/gate`).

## 7. File Upload & Download Attacks (Path Traversal, DoS, Stored XSS)
- **Risk:** Uploading oversized files (2 GB RAM exhaustion), path traversal (`../../app/main.py`), or malicious `.html`/`.svg` files executed in the platform origin.
- **Fixes Applied (`app/services/file_service.py`, `app/routers/challenges.py`):**
  - Extension whitelist (`ALLOWED_UPLOAD_EXTENSIONS`); `.svg` is excluded.
  - Streaming 64 KB chunked reader terminates and cleans up immediately if size exceeds `MAX_UPLOAD_SIZE_MB`.
  - Files are stored on disk under `uuid4().hex + ext` and verified via `Path.resolve()` containment inside `UPLOAD_DIR`.
  - Downloads enforce `media_type="application/octet-stream"`, `Content-Disposition: attachment`, and `X-Content-Type-Options: nosniff`.

## 8. ReDoS, CSV Formula Injection & AI Prompt Injection
- **Regex Flags:** `validate_regex_pattern` (`app/services/flag_checker.py`) rejects nested quantifier patterns and bounds submitted flag length to 255 characters.
- **CSV Export:** `sanitize_csv_cell` prefixes `'`, neutralizing Excel/Calc formula payloads (`=`, `+`, `-`, `@`, `\t`, `\r`).
- **AI Hint Prompt Injection:** `challenge.flag` is **never** passed into the Anthropic API prompt (`app/services/ai_hints.py`), and `redact_if_flag_leaked` acts as a secondary output filter.
- **Production Errors:** When `DEBUG=false`, Swagger (`/docs`, `/redoc`, `/openapi.json`) is disabled and unhandled exceptions return generic `"Internal server error."` without stack traces.

---

## Remaining Operational Hardening Notes
1. **Default Admin Password:** Change `admin` / `admin123` immediately upon first login.
2. **HTTPS via Tailscale:** Prefer `sudo tailscale serve --bg 8000` with `COOKIE_SECURE=true` so session cookies are encrypted over TLS even within the tailnet.
3. **Single-Worker Rate Limiting:** `Dockerfile` uses `--workers 1` so `slowapi` in-memory counters stay consistent across requests on a 2 GB RAM server. If scaling horizontally later, configure `slowapi` with a shared Redis backend.
