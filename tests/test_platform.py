from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from unittest.mock import AsyncMock, patch

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker

from app.config import settings
from app.database import Base, get_db
from app.main import app
from app.models import CTFConfig, Challenge, Hint, Solve, Submission, Team, User, utcnow
from app.services.flag_checker import process_flag_submission
from app.services.rate_limit import limiter
from app.services.security import hash_password


@pytest.fixture()
def db_session_factory(tmp_path, monkeypatch):
    db_file = tmp_path / "test_ctf.db"
    upload_dir = tmp_path / "uploads"
    upload_dir.mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr(settings, "UPLOAD_DIR", str(upload_dir))

    engine = create_engine(
        f"sqlite:///{db_file}",
        connect_args={"check_same_thread": False},
    )

    @event.listens_for(engine, "connect")
    def _fk_on(dbapi_conn, _):
        cur = dbapi_conn.cursor()
        cur.execute("PRAGMA foreign_keys=ON")
        cur.close()

    Base.metadata.create_all(bind=engine)
    TestingSession = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    # Seed baseline CTFConfig and Admin
    db = TestingSession()
    db.add(
        CTFConfig(
            id=1,
            title="BlackHatters Test CTF",
            user_mode="users",
            is_paused=False,
            is_frozen=False,
            ai_hints_enabled=True,
            ai_hint_cost=5,
            ai_hint_limit_per_user=2,
            require_kali_for_challenges=False,
        )
    )
    db.add(
        User(
            username="admin",
            email="admin@test.local",
            password_hash=hash_password("AdminPass123!"),
            role="admin",
            is_verified=True,
        )
    )
    db.commit()
    db.close()

    def override_get_db():
        s = TestingSession()
        try:
            yield s
        finally:
            s.close()

    app.dependency_overrides[get_db] = override_get_db
    limiter.enabled = False
    yield TestingSession
    app.dependency_overrides.clear()
    limiter.enabled = True
    engine.dispose()


@pytest.fixture()
def client(db_session_factory):
    with TestClient(app) as c:
        yield c


def get_csrf(client: TestClient) -> str:
    client.get("/gate")
    return client.cookies.get(settings.CSRF_COOKIE_NAME, "")


def register_and_login(client: TestClient, username: str, password: str = "Secret123!", email: str | None = None):
    csrf = get_csrf(client)
    resp = client.post(
        "/api/auth/register",
        json={
            "username": username,
            "email": email or f"{username}@test.local",
            "password": password,
        },
        headers={"X-CSRF-Token": csrf},
    )
    assert resp.status_code == 200, resp.text
    assert resp.json().get("pending_verification") is True

    with TestClient(app) as adm_client:
        adm_login, adm_csrf = login_user(adm_client, "admin", "AdminPass123!")
        assert adm_login.status_code == 200, adm_login.text
        users_list = adm_client.get("/api/admin/users").json()["users"]
        uid = next(u["id"] for u in users_list if u["username"] == username)
        ver = adm_client.post(f"/api/admin/users/{uid}/verify", headers={"X-CSRF-Token": adm_csrf})
        assert ver.status_code == 200 and ver.json()["is_verified"] is True

    login_resp, user_csrf = login_user(client, username, password)
    assert login_resp.status_code == 200, login_resp.text
    return user_csrf


def login_user(client: TestClient, username: str, password: str):
    csrf = get_csrf(client)
    resp = client.post(
        "/api/auth/login",
        json={"username": username, "password": password},
        headers={"X-CSRF-Token": csrf},
    )
    return resp, client.cookies.get(settings.CSRF_COOKIE_NAME, csrf)


# ---------------------------------------------------------------------------
# 1. Stealth Mode, Authentication & CSRF Tests
# ---------------------------------------------------------------------------

def test_stealth_landing_and_hidden_routes(client):
    home = client.get("/")
    assert home.status_code == 200
    # Unauthenticated landing page must NOT expose login/register/challenges/scoreboard links
    assert 'href="/challenges"' not in home.text
    assert 'href="/scoreboard"' not in home.text
    assert 'href="/gate"' not in home.text
    assert 'href="/login"' not in home.text

    # Unauthenticated access to protected pages returns stealth 404
    for path in ["/challenges", "/scoreboard", "/profile", "/admin"]:
        r = client.get(path)
        assert r.status_code == 404

    # Unauthenticated API requests return 401
    assert client.get("/api/scoreboard").status_code == 401
    assert client.get("/api/challenges/1").status_code == 401

    # Security headers present
    assert home.headers["X-Content-Type-Options"] == "nosniff"
    assert home.headers["X-Frame-Options"] == "DENY"
    assert "script-src 'self'" in home.headers["Content-Security-Policy"]


def test_home_has_no_sidebar_even_when_logged_in(client):
    register_and_login(client, "home_checker")
    home_logged_in = client.get("/")
    assert home_logged_in.status_code == 200
    assert 'id="left-sidebar"' not in home_logged_in.text
    assert 'id="arena-nav"' not in home_logged_in.text
    assert 'href="/#about"' in home_logged_in.text

    arena = client.get("/challenges")
    assert arena.status_code == 200
    assert 'id="left-sidebar"' not in arena.text
    assert 'id="arena-nav"' in arena.text


def test_csrf_enforced_and_auth_cookies(client, db_session_factory):
    client.get("/gate")
    # Missing X-CSRF-Token must fail with 403
    no_csrf = client.post(
        "/api/auth/register",
        json={"username": "attacker", "email": "a@b.c", "password": "Password1!"},
    )
    assert no_csrf.status_code == 403

    csrf = get_csrf(client)
    ok = client.post(
        "/api/auth/register",
        json={"username": "alice", "email": "alice@test.local", "password": "Password1!"},
        headers={"X-CSRF-Token": csrf},
    )
    assert ok.status_code == 200
    assert ok.json()["pending_verification"] is True
    # Registration does NOT grant an active arena session before admin approval
    assert client.get("/challenges").status_code == 404

    db = db_session_factory()
    alice = db.query(User).filter(User.username == "alice").first()
    alice.is_verified = True
    db.commit()
    db.close()

    login_ok, _ = login_user(client, "alice", "Password1!")
    assert login_ok.status_code == 200
    set_cookie_hdr = login_ok.headers.get("set-cookie", "").lower()
    assert "httponly" in set_cookie_hdr
    assert "samesite=lax" in set_cookie_hdr


# ---------------------------------------------------------------------------
# 2. Server-Side Authorization & Admin Security Tests
# ---------------------------------------------------------------------------

def test_authorization_blocks_non_admin_on_all_admin_routes(client):
    csrf = register_and_login(client, "student01")

    assert client.get("/admin").status_code == 403
    assert client.get("/admin/export/scoreboard.csv").status_code == 403
    assert (
        client.post(
            "/api/admin/challenges",
            json={
                "title": "Hack",
                "category": "Web",
                "description": "desc",
                "points": 100,
                "flag": "BH{x}",
                "flag_type": "static",
            },
            headers={"X-CSRF-Token": csrf},
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/api/admin/config",
            json={"is_paused": True},
            headers={"X-CSRF-Token": csrf},
        ).status_code
        == 403
    )
    assert (
        client.post(
            "/api/admin/users/1/toggle-ban",
            headers={"X-CSRF-Token": csrf},
        ).status_code
        == 403
    )


def test_admin_challenge_crud_file_validation_and_redos_guard(client):
    resp, csrf = login_user(client, "admin", "AdminPass123!")
    assert resp.status_code == 200

    # ReDoS regex pattern must be rejected
    redos = client.post(
        "/api/admin/challenges",
        json={
            "title": "Bad Regex",
            "category": "Misc",
            "description": "test",
            "points": 100,
            "flag": r"(a+)+$",
            "flag_type": "regex",
        },
        headers={"X-CSRF-Token": csrf},
    )
    assert redos.status_code == 400

    # Valid challenge creation
    created = client.post(
        "/api/admin/challenges",
        json={
            "title": "Web Target",
            "category": "Web",
            "description": "Find the token.",
            "points": 200,
            "flag": "BH{web_master}",
            "flag_type": "static",
        },
        headers={"X-CSRF-Token": csrf},
    )
    assert created.status_code == 200
    cid = created.json()["id"]

    # Unsafe .svg or .exe upload rejected
    bad_up = client.post(
        f"/api/admin/challenges/{cid}/files",
        files={"file": ("evil.svg", b"<svg onload=alert(1)>", "image/svg+xml")},
        headers={"X-CSRF-Token": csrf},
    )
    assert bad_up.status_code == 400

    # Safe .txt upload succeeds and downloads as octet-stream attachment
    good_up = client.post(
        f"/api/admin/challenges/{cid}/files",
        files={"file": ("notes.txt", b"hello blackhatters", "text/plain")},
        headers={"X-CSRF-Token": csrf},
    )
    assert good_up.status_code == 200
    fid = good_up.json()["id"]

    dl = client.get(f"/api/files/{fid}/download")
    assert dl.status_code == 200
    assert dl.content == b"hello blackhatters"
    assert "attachment" in dl.headers["content-disposition"]
    assert dl.headers["x-content-type-options"] == "nosniff"


# ---------------------------------------------------------------------------
# 3. Flag Verification, Anti-Leak, Race Condition & Rate Limit Tests
# ---------------------------------------------------------------------------

def test_flag_types_no_leak_and_submission_audit(client, db_session_factory):
    db = db_session_factory()
    c_static = Challenge(title="S1", category="Web", description="d", points=100, flag="BH{ExactFlag}", flag_type="static")
    c_ci = Challenge(title="S2", category="Crypto", description="d", points=150, flag="BH{CaseFlag}", flag_type="case_insensitive")
    c_rx = Challenge(title="S3", category="Network", description="d", points=200, flag=r"BH{port_(41641|51820)}", flag_type="regex")
    db.add_all([c_static, c_ci, c_rx])
    db.commit()
    ids = (c_static.id, c_ci.id, c_rx.id)
    db.close()

    csrf = register_and_login(client, "player1")

    # Ensure challenge detail NEVER leaks flag
    detail = client.get(f"/api/challenges/{ids[0]}").json()
    assert "flag" not in detail
    assert "BH{ExactFlag}" not in str(detail)

    # Wrong static case
    r1 = client.post(f"/api/challenges/{ids[0]}/submit", json={"flag": "bh{exactflag}"}, headers={"X-CSRF-Token": csrf})
    assert r1.status_code == 200 and r1.json()["correct"] is False

    # Correct static
    r2 = client.post(f"/api/challenges/{ids[0]}/submit", json={"flag": "BH{ExactFlag}"}, headers={"X-CSRF-Token": csrf})
    assert r2.json()["correct"] is True and r2.json()["points_awarded"] == 100

    # Duplicate solve rejected
    r3 = client.post(f"/api/challenges/{ids[0]}/submit", json={"flag": "BH{ExactFlag}"}, headers={"X-CSRF-Token": csrf})
    assert r3.json()["correct"] is False

    # Case-insensitive match
    r4 = client.post(f"/api/challenges/{ids[1]}/submit", json={"flag": "bh{CASEFLAG}"}, headers={"X-CSRF-Token": csrf})
    assert r4.json()["correct"] is True and r4.json()["user_score"] == 250

    # Regex match
    r5 = client.post(f"/api/challenges/{ids[2]}/submit", json={"flag": "BH{port_51820}"}, headers={"X-CSRF-Token": csrf})
    assert r5.json()["correct"] is True and r5.json()["user_score"] == 450

    # Verify submissions audit log captured both wrong and right attempts
    db = db_session_factory()
    subs = db.query(Submission).all()
    assert len(subs) == 4  # 1 wrong + 3 correct (duplicate check rejects before inserting another solve)
    db.close()


def test_concurrent_race_condition_prevents_double_points(db_session_factory):
    db = db_session_factory()
    user = User(username="racer", email="racer@test.local", password_hash=hash_password("Pass1234!"), role="user")
    chal = Challenge(title="Race", category="Web", description="race", points=300, flag="BH{race_safe}", flag_type="static")
    db.add_all([user, chal])
    db.commit()
    uid, cid = user.id, chal.id
    db.close()

    def worker():
        s = db_session_factory()
        try:
            u = s.query(User).filter(User.id == uid).first()
            c = s.query(Challenge).filter(Challenge.id == cid).first()
            cfg = s.query(CTFConfig).first()
            return process_flag_submission(s, u, c, "BH{race_safe}", "127.0.0.1", cfg)
        finally:
            s.close()

    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(lambda _: worker(), range(8)))

    successes = [r for r in results if r[0] is True]
    assert len(successes) == 1

    db = db_session_factory()
    assert db.query(Solve).filter(Solve.user_id == uid, Solve.challenge_id == cid).count() == 1
    db.close()


def test_rate_limit_blocks_rapid_flag_bruteforce(client, db_session_factory):
    db = db_session_factory()
    chal = Challenge(title="Brute", category="Crypto", description="d", points=100, flag="BH{secret}", flag_type="static")
    db.add(chal)
    db.commit()
    cid = chal.id
    db.close()

    csrf = register_and_login(client, "bruter")
    limiter.enabled = True
    try:
        limiter.reset()
        for _ in range(5):
            r = client.post(
                f"/api/challenges/{cid}/submit",
                json={"flag": "BH{wrong}"},
                headers={"X-CSRF-Token": csrf},
            )
            assert r.status_code == 200
        blocked = client.post(
            f"/api/challenges/{cid}/submit",
            json={"flag": "BH{wrong}"},
            headers={"X-CSRF-Token": csrf},
        )
        assert blocked.status_code == 429
    finally:
        limiter.enabled = False


# ---------------------------------------------------------------------------
# 4. Dynamic Scoring, Hints, Tie-Break, Freeze, CSV Sanitization & Teams
# ---------------------------------------------------------------------------

def test_dynamic_scoring_hints_tiebreak_freeze_and_csv(client, db_session_factory):
    db = db_session_factory()
    dyn = Challenge(
        title="DynChall",
        category="Forensics",
        description="d",
        points=500,
        is_dynamic=True,
        initial_points=500,
        min_points=100,
        decay=2,
        flag="BH{dyn}",
        flag_type="static",
    )
    static_ch = Challenge(
        title="StaticChall",
        category="Misc",
        description="d",
        points=200,
        is_dynamic=False,
        flag="BH{static}",
        flag_type="static",
    )
    db.add_all([dyn, static_ch])
    db.flush()
    hint = Hint(challenge_id=static_ch.id, content="Check the footer", cost=50, order=1)
    db.add(hint)

    # Create a formula-injection username to test CSV neutralization
    u_a = User(username="=cmd|alpha", email="a@test.local", password_hash=hash_password("Pass1234!"), role="user", is_verified=True)
    u_b = User(username="bravo", email="b@test.local", password_hash=hash_password("Pass1234!"), role="user", is_verified=True)
    u_c = User(username="charlie", email="c@test.local", password_hash=hash_password("Pass1234!"), role="user", is_verified=True)
    db.add_all([u_a, u_b, u_c])
    db.commit()
    dyn_id, stat_id, hint_id = dyn.id, static_ch.id, hint.id
    db.close()

    # Alpha cannot buy a 50-pt hint with 0 points
    _, csrf_a = login_user(client, "=cmd|alpha", "Pass1234!")
    no_pts = client.post(f"/api/hints/{hint_id}/unlock", headers={"X-CSRF-Token": csrf_a})
    assert no_pts.status_code == 400

    # Alpha solves static (200 pts), then buys hint (-50 pts -> 150 pts)
    client.post(f"/api/challenges/{stat_id}/submit", json={"flag": "BH{static}"}, headers={"X-CSRF-Token": csrf_a})
    buy1 = client.post(f"/api/hints/{hint_id}/unlock", headers={"X-CSRF-Token": csrf_a})
    assert buy1.status_code == 200 and buy1.json()["user_score"] == 150
    # Second unlock is free / idempotent (cannot deduct twice)
    buy2 = client.post(f"/api/hints/{hint_id}/unlock", headers={"X-CSRF-Token": csrf_a})
    assert buy2.json()["already_unlocked"] is True and buy2.json()["user_score"] == 150

    # Bravo solves static later; Alpha buys nothing vs Bravo... let's give Alpha & Bravo equal scores via dyn
    # Alpha solves dynamic (1st solve -> 500 pts)
    s_a = client.post(f"/api/challenges/{dyn_id}/submit", json={"flag": "BH{dyn}"}, headers={"X-CSRF-Token": csrf_a})
    assert s_a.json()["points_awarded"] == 500

    # Bravo solves dynamic (2nd solve -> decays from 500 down to 400!)
    _, csrf_b = login_user(client, "bravo", "Pass1234!")
    s_b = client.post(f"/api/challenges/{dyn_id}/submit", json={"flag": "BH{dyn}"}, headers={"X-CSRF-Token": csrf_b})
    assert s_b.json()["points_awarded"] < 500

    # Charlie solves dynamic (3rd solve -> reaches min_points=100!)
    _, csrf_c = login_user(client, "charlie", "Pass1234!")
    s_c = client.post(f"/api/challenges/{dyn_id}/submit", json={"flag": "BH{dyn}"}, headers={"X-CSRF-Token": csrf_c})
    assert s_c.json()["points_awarded"] == 100

    # Tie-breaker check: Bravo solved dyn earlier than Charlie, both have 100 pts -> Bravo ranks above Charlie
    board = client.get("/api/scoreboard").json()["scoreboard"]
    names = [row["name"] for row in board]
    assert names.index("bravo") < names.index("charlie")

    # Freeze scoreboard as admin, backdating prior solves cleanly before freeze checkpoint
    _, csrf_adm = login_user(client, "admin", "AdminPass123!")
    client.post("/api/admin/config", json={"is_frozen": True}, headers={"X-CSRF-Token": csrf_adm})

    db = db_session_factory()
    cfg = db.query(CTFConfig).first()
    for s in db.query(Solve).all():
        s.solved_at = cfg.frozen_at - timedelta(seconds=10)
    db.commit()
    db.close()

    _, csrf_c = login_user(client, "charlie", "Pass1234!")
    client.post(f"/api/challenges/{stat_id}/submit", json={"flag": "BH{static}"}, headers={"X-CSRF-Token": csrf_c})
    frozen_board = client.get("/api/scoreboard").json()
    assert frozen_board["is_frozen"] is True
    charlie_frozen = next(r for r in frozen_board["scoreboard"] if r["name"] == "charlie")
    assert charlie_frozen["score"] == 100  # Freeze excludes post-freeze solve

    # Admin live CSV export shows live score AND neutralizes '=cmd|alpha' formula injection
    _, csrf_adm = login_user(client, "admin", "AdminPass123!")
    csv_resp = client.get("/admin/export/scoreboard.csv")
    assert csv_resp.status_code == 200
    assert "'=cmd|alpha" in csv_resp.text
    assert "charlie,user,300," in csv_resp.text


def test_team_mode_shared_scoring_and_duplicate_block(client, db_session_factory):
    db = db_session_factory()
    cfg = db.query(CTFConfig).first()
    cfg.user_mode = "teams"
    ch = Challenge(title="TeamChall", category="Web", description="d", points=250, flag="BH{team_win}", flag_type="static")
    db.add(ch)
    db.commit()
    cid = ch.id
    db.close()

    csrf1 = register_and_login(client, "mate1")
    team_res = client.post(
        "/api/profile/team",
        json={"action": "create", "team_name": "RedSquad"},
        headers={"X-CSRF-Token": csrf1},
    )
    assert team_res.status_code == 200
    invite = team_res.json()["invite_code"]

    # Mate 1 solves challenge for RedSquad
    s1 = client.post(f"/api/challenges/{cid}/submit", json={"flag": "BH{team_win}"}, headers={"X-CSRF-Token": csrf1})
    assert s1.json()["correct"] is True and s1.json()["points_awarded"] == 250

    # Mate 2 joins RedSquad and cannot re-solve the same challenge
    csrf2 = register_and_login(client, "mate2")
    j2 = client.post(
        "/api/profile/team",
        json={"action": "join", "invite_code": invite},
        headers={"X-CSRF-Token": csrf2},
    )
    assert j2.status_code == 200
    s2 = client.post(f"/api/challenges/{cid}/submit", json={"flag": "BH{team_win}"}, headers={"X-CSRF-Token": csrf2})
    assert s2.json()["correct"] is False

    board = client.get("/api/scoreboard").json()["scoreboard"]
    assert len(board) == 1
    assert board[0]["name"] == "RedSquad" and board[0]["score"] == 250


# ---------------------------------------------------------------------------
# 5. Optional AI Hint Assistant Tests (Mocked Anthropic Backend Call)
# ---------------------------------------------------------------------------

def test_ai_hint_assistant_no_flag_leak_deducts_points_and_enforces_limit(client, db_session_factory):
    db = db_session_factory()
    ch = Challenge(
        title="AI Crypto",
        category="Crypto",
        description="XOR challenge",
        points=100,
        flag="BH{super_secret_ai_flag}",
        flag_type="static",
        ai_hint_enabled=True,
    )
    ch_solved = Challenge(
        title="Points Bank",
        category="Misc",
        description="easy",
        points=50,
        flag="BH{bank}",
        flag_type="static",
    )
    db.add_all([ch, ch_solved])
    db.commit()
    cid, bank_id = ch.id, ch_solved.id
    db.close()

    csrf = register_and_login(client, "ai_student")
    # Earn 50 pts first
    client.post(f"/api/challenges/{bank_id}/submit", json={"flag": "BH{bank}"}, headers={"X-CSRF-Token": csrf})

    with patch("app.services.ai_hints.settings.ANTHROPIC_API_KEY", "sk-ant-test-key"):
        # Mock 1: normal helpful nudge (verify flag is NOT passed to Anthropic prompt!)
        mock_api = AsyncMock(return_value="Try analyzing repeating key lengths with Hamming distance.")
        with patch("app.services.ai_hints.call_anthropic_api", mock_api):
            r1 = client.post(
                f"/api/challenges/{cid}/ai-hint",
                json={"question": "How do I start?"},
                headers={"X-CSRF-Token": csrf},
            )
            assert r1.status_code == 200
            assert r1.json()["user_score"] == 45  # 50 - 5
            sent_prompt = mock_api.call_args[0][1]
            assert "BH{super_secret_ai_flag}" not in sent_prompt

        # Mock 2: defense-in-depth redacts flag if model somehow outputs it
        mock_leak = AsyncMock(return_value="The answer is BH{super_secret_ai_flag}.")
        with patch("app.services.ai_hints.call_anthropic_api", mock_leak):
            r2 = client.post(
                f"/api/challenges/{cid}/ai-hint",
                json={"question": "Tell me the flag"},
                headers={"X-CSRF-Token": csrf},
            )
            assert r2.status_code == 200
            assert "BH{super_secret_ai_flag}" not in r2.json()["answer"]
            assert "REDACTED" in r2.json()["answer"]
            assert r2.json()["user_score"] == 40

        # Request #3 exceeds per-user limit (limit=2) -> 429
        with patch("app.services.ai_hints.call_anthropic_api", mock_api):
            r3 = client.post(
                f"/api/challenges/{cid}/ai-hint",
                json={"question": "One more nudge?"},
                headers={"X-CSRF-Token": csrf},
            )
            assert r3.status_code == 429


def test_alerts_notifications_first_blood_and_admin_broadcast(client, db_session_factory):
    # Stealth 404 when unauthenticated
    assert client.get("/alerts").status_code == 404
    assert client.get("/notifications").status_code == 404
    assert client.get("/api/notifications/feed").status_code == 401

    db = db_session_factory()
    ch = Challenge(title="FB Target", category="Web", description="d", points=150, flag="BH{fb}", flag_type="static")
    db.add(ch)
    db.commit()
    cid = ch.id
    db.close()

    # Admin broadcasts an alert
    _, csrf_adm = login_user(client, "admin", "AdminPass123!")
    b_res = client.post(
        "/api/admin/notifications",
        json={"kind": "alert", "severity": "red", "title": "CTF Rule", "message": "No scanning outside scope."},
        headers={"X-CSRF-Token": csrf_adm},
    )
    assert b_res.status_code == 200

    # Student registers, cannot broadcast (403), solves challenge -> gets First Blood notification
    csrf_u = register_and_login(client, "fb_solver")
    forbid = client.post(
        "/api/admin/notifications",
        json={"kind": "alert", "severity": "red", "title": "Fake", "message": "x"},
        headers={"X-CSRF-Token": csrf_u},
    )
    assert forbid.status_code == 403

    solve_res = client.post(
        f"/api/challenges/{cid}/submit",
        json={"flag": "BH{fb}"},
        headers={"X-CSRF-Token": csrf_u},
    )
    assert solve_res.json()["correct"] is True

    feed = client.get("/api/notifications/feed").json()
    assert feed["alerts_unread"] == 2  # Broadcast alert + admin-probe security warning
    assert feed["notifications_unread"] == 1
    assert any("FIRST BLOOD" in item["title"] for item in feed["recent"])
    assert any("CTF Rule" in item["title"] for item in feed["recent"])

    # Alerts & notifications HTML pages work and mark-read clears unread count
    assert client.get("/alerts").status_code == 200
    assert client.get("/notifications").status_code == 200

    mark_res = client.post(
        "/api/notifications/read-all",
        json={"kind": None},
        headers={"X-CSRF-Token": csrf_u},
    )
    assert mark_res.status_code == 200
    assert mark_res.json()["alerts_unread"] == 0
    assert mark_res.json()["notifications_unread"] == 0


def test_audio_playlist_and_range_streaming(client, tmp_path, monkeypatch):
    music_dir = tmp_path / "music"
    music_dir.mkdir(parents=True, exist_ok=True)
    for idx in [10, 2, 1, 5, 3, 4]:
        (music_dir / f"Track - Part {idx}.mp3").write_bytes(b"ID3" + b"\x00" * 1024)
    monkeypatch.setattr(settings, "MUSIC_DIR", str(music_dir))

    pl = client.get("/api/audio/playlist")
    assert pl.status_code == 200
    tracks = pl.json()["tracks"]
    assert [t["name"] for t in tracks] == [
        "Track - Part 1",
        "Track - Part 2",
        "Track - Part 3",
        "Track - Part 4",
        "Track - Part 5",
        "Track - Part 10",
    ]

    # Range streaming returns 206 Partial Content
    stream = client.get(tracks[0]["url"], headers={"Range": "bytes=0-15"})
    assert stream.status_code == 206
    assert len(stream.content) == 16

    # Invalid track index safely returns 404
    assert client.get("/media/music/99").status_code == 404


def test_admin_login_audit_logs_and_user_suspend(client, db_session_factory):
    from app.models import LoginLog

    csrf_u = register_and_login(client, "susp_user", "ValidPass123!")
    # Wrong password attempt
    bad_resp, _ = login_user(client, "susp_user", "WrongPass!")
    assert bad_resp.status_code == 401

    # Admin checks login logs & suspends user
    _, csrf_adm = login_user(client, "admin", "AdminPass123!")
    admin_html = client.get("/admin")
    assert admin_html.status_code == 200
    assert "LOGIN ACTIVITY AUDIT" in admin_html.text

    db = db_session_factory()
    u = db.query(User).filter(User.username == "susp_user").first()
    uid = u.id
    logs = db.query(LoginLog).filter(LoginLog.identifier == "susp_user").all()
    assert any(lg.success is True for lg in logs)
    assert any(lg.success is False for lg in logs)
    db.close()

    ban = client.post(f"/api/admin/users/{uid}/toggle-ban", headers={"X-CSRF-Token": csrf_adm})
    assert ban.status_code == 200 and ban.json()["is_banned"] is True

    # Suspended user cannot log in
    blocked, _ = login_user(client, "susp_user", "ValidPass123!")
    assert blocked.status_code == 403


def test_threats_stealth_concurrent_bot_and_rules(client, db_session_factory):
    from app.models import ThreatEvent, UserSession

    # Stealth 404 when unauthenticated
    assert client.get("/threats").status_code == 404

    # Register & login from Device A
    register_and_login(client, "dual_op", "DualPass123!")

    # Simultaneous login to same account from Device B (different User-Agent)
    with TestClient(app) as client_b:
        client_b.headers.update({"User-Agent": "Mozilla/5.0 DualDeviceChrome/125"})
        resp_b, csrf_b = login_user(client_b, "dual_op", "DualPass123!")
        assert resp_b.status_code == 200

        # Trigger non-admin /admin probe
        probe = client_b.get("/admin")
        assert probe.status_code == 403

        # Automated / AI agent User-Agent detection on active session
        client_b.headers.update({"User-Agent": "sqlmap/1.7.8"})
        feed_b = client_b.get("/api/notifications/feed")
        assert feed_b.status_code == 200
        assert feed_b.json()["threats_unread"] >= 1

        # Regular user sees personal warnings + rules on /threats
        threats_user_page = client_b.get("/threats")
        assert threats_user_page.status_code == 200
        assert "SINGLE ACCOUNT INTEGRITY" in threats_user_page.text
        assert "CONCURRENT LOGIN ON SAME ACCOUNT" in threats_user_page.text

        # Regular user cannot resolve threats via admin API
        db = db_session_factory()
        first_threat = db.query(ThreatEvent).first()
        tid = first_threat.id
        threat_types = {t.threat_type for t in db.query(ThreatEvent).all()}
        sess_b = (
            db.query(UserSession)
            .filter(UserSession.user_agent.contains("DualDeviceChrome"))
            .first()
        )
        sid = sess_b.id
        db.close()

        assert "CONCURRENT_SESSION" in threat_types
        assert "ADMIN_PROBE" in threat_types
        assert "AI_AGENT_OR_BOT" in threat_types

        forbid = client_b.post(f"/api/admin/threats/{tid}/resolve", headers={"X-CSRF-Token": csrf_b})
        assert forbid.status_code == 403

        # Admin manages rules, resolves threat, revokes Device B session, and deletes a threat
        _, csrf_adm = login_user(client, "admin", "AdminPass123!")
        adm_threats = client.get("/threats")
        assert adm_threats.status_code == 200
        assert "LIVE SECURITY THREATS MONITOR" in adm_threats.text

        cfg_res = client.post(
            "/api/admin/config",
            json={"ctf_rules": "1. STRICT CUSTOM RULE :: No unauthorized agents."},
            headers={"X-CSRF-Token": csrf_adm},
        )
        assert cfg_res.status_code == 200
        assert "STRICT CUSTOM RULE" in client.get("/threats").text

        res_ok = client.post(f"/api/admin/threats/{tid}/resolve", headers={"X-CSRF-Token": csrf_adm})
        assert res_ok.status_code == 200 and res_ok.json()["is_resolved"] is True

        # Revoking Device B's session immediately invalidates its cookie
        rev_ok = client.post(f"/api/admin/sessions/{sid}/revoke", headers={"X-CSRF-Token": csrf_adm})
        assert rev_ok.status_code == 200
        assert client_b.get("/challenges").status_code == 404

        del_ok = client.delete(f"/api/admin/threats/{tid}", headers={"X-CSRF-Token": csrf_adm})
        assert del_ok.status_code == 200


def test_registration_requires_admin_verification_and_reject(client, db_session_factory):
    csrf = get_csrf(client)
    reg1 = client.post(
        "/api/auth/register",
        json={"username": "pending_op", "email": "pending@test.local", "password": "PendingPass123!"},
        headers={"X-CSRF-Token": csrf},
    )
    assert reg1.status_code == 200 and reg1.json()["pending_verification"] is True
    assert client.get("/challenges").status_code == 404

    # Cannot log in while unverified
    early_login, _ = login_user(client, "pending_op", "PendingPass123!")
    assert early_login.status_code == 403
    assert "pending verification" in early_login.json()["detail"].lower()

    # Register second spam user
    reg2 = client.post(
        "/api/auth/register",
        json={"username": "spam_op", "email": "spam@test.local", "password": "SpamPass123!"},
        headers={"X-CSRF-Token": csrf},
    )
    assert reg2.status_code == 200

    # Admin inspects /admin, rejects spam_op, approves pending_op
    _, csrf_adm = login_user(client, "admin", "AdminPass123!")
    adm_page = client.get("/admin")
    assert adm_page.status_code == 200
    assert "PENDING ACCOUNT VERIFICATIONS (2)" in adm_page.text
    assert "pending_op" in adm_page.text

    users = client.get("/api/admin/users").json()["users"]
    pid = next(u["id"] for u in users if u["username"] == "pending_op")
    sid = next(u["id"] for u in users if u["username"] == "spam_op")

    rej = client.delete(f"/api/admin/users/{sid}", headers={"X-CSRF-Token": csrf_adm})
    assert rej.status_code == 200

    ver = client.post(f"/api/admin/users/{pid}/verify", headers={"X-CSRF-Token": csrf_adm})
    assert ver.status_code == 200 and ver.json()["is_verified"] is True

    # Approved operator logs in and accesses challenges cleanly
    with TestClient(app) as op_client:
        ok_login, op_csrf = login_user(op_client, "pending_op", "PendingPass123!")
        assert ok_login.status_code == 200
        assert op_client.get("/challenges").status_code == 200

        # Non-admin cannot verify or delete users
        assert op_client.post(f"/api/admin/users/{pid}/verify", headers={"X-CSRF-Token": op_csrf}).status_code == 403
        assert op_client.delete(f"/api/admin/users/{pid}", headers={"X-CSRF-Token": op_csrf}).status_code == 403

        # Admin revoking verification kills active session and blocks re-login
        unver = client.post(f"/api/admin/users/{pid}/unverify", headers={"X-CSRF-Token": csrf_adm})
        assert unver.status_code == 200 and unver.json()["is_verified"] is False
        assert op_client.get("/challenges").status_code == 404

    blocked, _ = login_user(client, "pending_op", "PendingPass123!")
    assert blocked.status_code == 403


def test_scoreboard_shows_verified_zero_pts_and_live_online_status(client):
    # Pending user must NOT appear on scoreboard before admin verification
    csrf = get_csrf(client)
    reg_p = client.post(
        "/api/auth/register",
        json={"username": "wait_op", "email": "wait@test.local", "password": "WaitPass123!"},
        headers={"X-CSRF-Token": csrf},
    )
    assert reg_p.status_code == 200

    _, csrf_adm = login_user(client, "admin", "AdminPass123!")
    board_before = client.get("/api/scoreboard").json()["scoreboard"]
    assert not any(r["name"] == "wait_op" for r in board_before)

    # Once verified and logged in with 0 pts, operator appears live on scoreboard
    users = client.get("/api/admin/users").json()["users"]
    wid = next(u["id"] for u in users if u["username"] == "wait_op")
    assert client.post(f"/api/admin/users/{wid}/verify", headers={"X-CSRF-Token": csrf_adm}).status_code == 200

    with TestClient(app) as op_client:
        ok, op_csrf = login_user(op_client, "wait_op", "WaitPass123!")
        assert ok.status_code == 200
        payload_on = op_client.get("/api/scoreboard").json()
        row_on = next(r for r in payload_on["scoreboard"] if r["name"] == "wait_op")
        assert row_on["score"] == 0
        assert row_on["is_online"] is True
        assert payload_on["online_total"] >= 1

        # Logout flips live status to offline
        assert op_client.post("/api/auth/logout", headers={"X-CSRF-Token": op_csrf}).status_code == 200

    payload_off = client.get("/api/scoreboard").json()
    row_off = next(r for r in payload_off["scoreboard"] if r["name"] == "wait_op")
    assert row_off["is_online"] is False


def test_admin_password_reset_allows_user_custom_password(client, db_session_factory):
    csrf_u = register_and_login(client, "pw_user", "InitialPass1!")
    with TestClient(app) as adm_client:
        _, csrf_adm = login_user(adm_client, "admin", "AdminPass123!")
        uid = next(u["id"] for u in adm_client.get("/api/admin/users").json()["users"] if u["username"] == "pw_user")
        reset_res = adm_client.post(
            f"/api/admin/users/{uid}/reset-password",
            json={"new_password": "TempReset99!"},
            headers={"X-CSRF-Token": csrf_adm},
        )
        assert reset_res.status_code == 200
        assert reset_res.json()["must_change_password"] is True

    # User logs in with temporary password -> directed to /profile to set own password
    login_resp, csrf_tmp = login_user(client, "pw_user", "TempReset99!")
    assert login_resp.status_code == 200
    assert login_resp.json()["must_change_password"] is True
    assert "/profile" in login_resp.json()["redirect"]

    # Visiting /challenges redirects to /profile until user sets their chosen password
    ch_redir = client.get("/challenges", follow_redirects=False)
    assert ch_redir.status_code == 302
    assert "/profile" in ch_redir.headers["location"]

    # User sets whatever password they want (no current_password needed during forced reset)
    chg = client.post(
        "/api/auth/change-password",
        json={"current_password": "", "new_password": "MyOwnCustomPassword#2026", "confirm_password": "MyOwnCustomPassword#2026"},
        headers={"X-CSRF-Token": csrf_tmp},
    )
    assert chg.status_code == 200

    # User can now access /challenges and re-login with their own password
    assert client.get("/challenges").status_code == 200
    assert login_user(client, "pw_user", "MyOwnCustomPassword#2026")[0].status_code == 200


def test_admin_bulk_challenge_expiry(client):
    _, csrf_adm = login_user(client, "admin", "AdminPass123!")
    ids = []
    for idx in range(2):
        res = client.post(
            "/api/admin/challenges",
            json={
                "title": f"Bulk Exp {idx}",
                "category": "Web",
                "description": "test",
                "points": 100,
                "flag": "FLAG{exp}",
                "flag_type": "static",
            },
            headers={"X-CSRF-Token": csrf_adm},
        )
        assert res.status_code == 200
        ids.append(res.json()["id"])

    # Set exact datetime
    r_set = client.post(
        "/api/admin/challenges/bulk-expiry",
        json={"ids": ids, "mode": "set", "expires_at": "2030-06-15T12:00:00Z"},
        headers={"X-CSRF-Token": csrf_adm},
    )
    assert r_set.status_code == 200 and r_set.json()["affected"] == 2
    assert "2030-06-15T12:00:00" in client.get(f"/api/admin/challenges/{ids[0]}").json()["expires_at"]

    # Shift forward (+5 days) then backward (-3 days) -> net +2 days (2030-06-17)
    r_fwd = client.post(
        "/api/admin/challenges/bulk-expiry",
        json={"ids": ids, "mode": "shift", "days": 5},
        headers={"X-CSRF-Token": csrf_adm},
    )
    assert r_fwd.status_code == 200
    r_back = client.post(
        "/api/admin/challenges/bulk-expiry",
        json={"ids": ids, "mode": "shift", "days": -3},
        headers={"X-CSRF-Token": csrf_adm},
    )
    assert r_back.status_code == 200
    assert "2030-06-17T12:00:00" in client.get(f"/api/admin/challenges/{ids[1]}").json()["expires_at"]

    # Clear expiry -> Never
    r_clr = client.post(
        "/api/admin/challenges/bulk-expiry",
        json={"ids": ids, "mode": "clear"},
        headers={"X-CSRF-Token": csrf_adm},
    )
    assert r_clr.status_code == 200
    assert client.get(f"/api/admin/challenges/{ids[0]}").json()["expires_at"] == ""


def test_upcoming_event_fee_min_players_and_registration(client):
    _, csrf_adm = login_user(client, "admin", "AdminPass123!")

    # Create event with fee, minimum players, 0 filled spots, and swapped DD/MM ISO string
    res = client.post(
        "/api/admin/events",
        data={
            "title": "Paid CTF 2026",
            "description": "Competitive paid CTF event",
            "badge_text": "Hosted by Black Hatters",
            "is_hosted": "true",
            "event_date_label": "Dec 15, 2026 · 18:00",
            "countdown_iso": "2026-15-12T18:00:00",
            "filled_spots": "0",
            "total_spots": "60",
            "allow_registration": "true",
            "entry_fee_lkr": "300",
            "min_players": "10",
            "registration_note": "Minimum 10 players required to launch event.",
        },
        headers={"X-CSRF-Token": csrf_adm},
    )
    assert res.status_code == 200, res.text
    ev_id = res.json()["id"]

    # Verify Admin state normalizes swapped date and preserves fee / min players / 0 spots
    adm_state = client.get("/api/admin/state").json()
    ev_row = next(e for e in adm_state["ev"] if e["id"] == ev_id)
    assert ev_row["iso"] == "2026-12-15T18:00:00"
    assert ev_row["fee"] == 300
    assert ev_row["minp"] == 10
    assert ev_row["s"] == 0

    with TestClient(app) as pclient:
        p_csrf = register_and_login(pclient, "evt_player")
        alerts_html = pclient.get("/alerts").text
        assert "Entry fee: Rs. 300/=" in alerts_html
        assert "Min 10 players required (0/10)" in alerts_html
        assert 'data-t="2026-12-15T18:00:00"' in alerts_html
        assert "0<small>of 60 spots</small>" in alerts_html

        # Register via API and verify idempotency
        reg1 = pclient.post(f"/api/events/{ev_id}/register", headers={"X-CSRF-Token": p_csrf})
        assert reg1.status_code == 200, reg1.text
        d1 = reg1.json()
        assert d1["is_registered"] is True
        assert d1["filled_spots"] == 1
        assert d1["registrants"] == ["evt_player"]

        reg_dup = pclient.post(f"/api/events/{ev_id}/register", headers={"X-CSRF-Token": p_csrf})
        assert reg_dup.status_code == 200
        assert reg_dup.json()["filled_spots"] == 1

        # Admin sees registrant (re-login because register_and_login uses an admin session internally)
        _, csrf_adm = login_user(client, "admin", "AdminPass123!")
        regs_res = client.get(f"/api/admin/events/{ev_id}/registrations")
        assert regs_res.status_code == 200
        regs_list = regs_res.json()["registrations"]
        assert len(regs_list) == 1 and regs_list[0]["username"] == "evt_player"
        reg_id = regs_list[0]["id"]

        # Withdraw via player API
        unreg = pclient.delete(f"/api/events/{ev_id}/register", headers={"X-CSRF-Token": p_csrf})
        assert unreg.status_code == 200
        assert unreg.json()["is_registered"] is False
        assert unreg.json()["filled_spots"] == 0

        # Re-register and let Admin remove registrant
        assert pclient.post(f"/api/events/{ev_id}/register", headers={"X-CSRF-Token": p_csrf}).json()["filled_spots"] == 1
        rm = client.delete(
            f"/api/admin/events/{ev_id}/registrations/{reg_id}",
            headers={"X-CSRF-Token": csrf_adm},
        )
        assert rm.status_code == 200
        assert rm.json()["filled_spots"] == 0


def test_challenge_detail_page_and_open_timer(client, db_session_factory):
    from app.models import ChallengeAttempt

    # Admin creates an active challenge and an expired challenge
    _, csrf_adm = login_user(client, "admin", "AdminPass123!")
    active_res = client.post(
        "/api/admin/challenges",
        json={
            "title": "Timer Lab Active",
            "category": "Web",
            "description": "Inspect this target on its dedicated detail page.",
            "points": 250,
            "flag": "BH{timer_flag}",
            "flag_type": "static",
            "hints": [{"content": "Check HTTP headers.", "cost": 25}],
        },
        headers={"X-CSRF-Token": csrf_adm},
    )
    assert active_res.status_code == 200
    active_id = active_res.json()["id"]

    past_iso = (utcnow() - timedelta(days=10)).isoformat() + "Z"
    exp_res = client.post(
        "/api/admin/challenges",
        json={
            "title": "Timer Lab Expired",
            "category": "Crypto",
            "description": "This challenge is already expired.",
            "points": 150,
            "flag": "BH{old_flag}",
            "flag_type": "static",
            "expires_at": past_iso,
        },
        headers={"X-CSRF-Token": csrf_adm},
    )
    assert exp_res.status_code == 200
    exp_id = exp_res.json()["id"]

    # Unauthenticated access stays stealth 404
    with TestClient(app) as anon:
        assert anon.get(f"/challenges/{active_id}").status_code == 404

    with TestClient(app) as pclient:
        p_csrf = register_and_login(pclient, "timer_player")
        # Make player older than 5-day grace so exp_id is truly expired for them
        db = db_session_factory()
        try:
            u = db.query(User).filter(User.username == "timer_player").first()
            u.created_at = utcnow() - timedelta(days=20)
            u.grace_until = None
            db.commit()
            player_id = u.id
        finally:
            db.close()

        arena_html = pclient.get("/challenges").text
        assert f'href="/challenges/{active_id}"' in arena_html
        assert f'href="/challenges/{exp_id}"' not in arena_html

        # Opening dedicated detail page starts ChallengeAttempt timer from 00:00:00
        page1 = pclient.get(f"/challenges/{active_id}")
        assert page1.status_code == 200
        assert "Timer Lab Active" in page1.text
        assert "Open Timer" in page1.text
        assert "RUNNING" in page1.text
        assert "BH{timer_flag}" not in page1.text

        # Backdate started_at by 75s to confirm persisted elapsed timer survives reload
        db = db_session_factory()
        try:
            att = (
                db.query(ChallengeAttempt)
                .filter(ChallengeAttempt.challenge_id == active_id, ChallengeAttempt.user_id == player_id)
                .first()
            )
            assert att is not None and att.completed_at is None
            att.started_at = utcnow() - timedelta(seconds=75)
            db.commit()
        finally:
            db.close()

        detail_json = pclient.get(f"/api/challenges/{active_id}").json()
        assert detail_json["timer_state"] == "running"
        assert detail_json["elapsed_seconds"] >= 75

        # Submitting correct flag records elapsed_seconds and stops timer
        sub = pclient.post(
            f"/api/challenges/{active_id}/submit",
            json={"flag": "BH{timer_flag}"},
            headers={"X-CSRF-Token": p_csrf},
        )
        assert sub.status_code == 200 and sub.json()["correct"] is True
        assert sub.json()["elapsed_seconds"] >= 75

        page2 = pclient.get(f"/challenges/{active_id}").text
        assert "STOPPED · SOLVED" in page2
        assert "timer_player" in page2

        # Expired challenge does NOT start a fresh attempt and shows stopped state
        exp_page = pclient.get(f"/challenges/{exp_id}")
        assert exp_page.status_code == 200
        assert "STOPPED · EXPIRED" in exp_page.text
        db = db_session_factory()
        try:
            no_att = (
                db.query(ChallengeAttempt)
                .filter(ChallengeAttempt.challenge_id == exp_id, ChallengeAttempt.user_id == player_id)
                .first()
            )
            assert no_att is None
        finally:
            db.close()

    # Hidden challenge: Admin preview must NOT run/record timer
    _, csrf_adm = login_user(client, "admin", "AdminPass123!")
    hid_res = client.post(
        "/api/admin/challenges",
        json={
            "title": "Hidden Preview Task",
            "category": "Misc",
            "description": "Hidden task",
            "points": 100,
            "flag": "BH{hidden_flag}",
            "flag_type": "static",
            "is_hidden": True,
        },
        headers={"X-CSRF-Token": csrf_adm},
    )
    assert hid_res.status_code == 200
    hid_id = hid_res.json()["id"]
    hid_page = client.get(f"/challenges/{hid_id}")
    assert hid_page.status_code == 200
    assert "PAUSED · HIDDEN" in hid_page.text
    assert client.get(f"/api/challenges/{hid_id}").json()["timer_state"] == "paused-hidden"
    db = db_session_factory()
    try:
        assert db.query(ChallengeAttempt).filter(ChallengeAttempt.challenge_id == hid_id).count() == 0
    finally:
        db.close()


def test_extended_blue_challenge_detail_and_ctf_paused_timer(client, db_session_factory):
    from app.models import ChallengeAttempt, UserChallengeExtension

    _, csrf_adm = login_user(client, "admin", "AdminPass123!")
    past_iso = (utcnow() - timedelta(days=8)).isoformat() + "Z"
    exp_res = client.post(
        "/api/admin/challenges",
        json={
            "title": "Blue Reopened Task",
            "category": "Forensics",
            "description": "Expired task reopened for extended player.",
            "points": 120,
            "flag": "BH{blue_reopen}",
            "flag_type": "static",
            "expires_at": past_iso,
        },
        headers={"X-CSRF-Token": csrf_adm},
    )
    assert exp_res.status_code == 200
    cid = exp_res.json()["id"]

    with TestClient(app) as pclient:
        p_csrf = register_and_login(pclient, "blue_player")
        # Pause CTF and confirm timer does NOT start while paused, nor allow flag submit
        db = db_session_factory()
        try:
            u = db.query(User).filter(User.username == "blue_player").first()
            u.created_at = utcnow() - timedelta(days=20)
            u.grace_until = None
            db.add(
                UserChallengeExtension(
                    user_id=u.id,
                    challenge_id=cid,
                    extended_until=utcnow() + timedelta(days=5),
                )
            )
            cfg = db.query(CTFConfig).first()
            cfg.is_paused = True
            db.commit()
            pid = u.id
        finally:
            db.close()

        paused_page = pclient.get(f"/challenges/{cid}")
        assert paused_page.status_code == 200
        assert "no-store" in (paused_page.headers.get("cache-control") or "")
        assert "cd-extended" in paused_page.text
        assert "EXTENDED 5D+ WINDOW" in paused_page.text
        assert "PAUSED · CTF PAUSED" in paused_page.text
        assert "CTF is currently paused by administrators." in paused_page.text

        db = db_session_factory()
        try:
            assert db.query(ChallengeAttempt).filter(ChallengeAttempt.challenge_id == cid, ChallengeAttempt.user_id == pid).count() == 0
            cfg = db.query(CTFConfig).first()
            cfg.is_paused = False
            db.commit()
        finally:
            db.close()

        # Once unpaused, blue-extended challenge opens with running timer and accepts flag
        live_page = pclient.get(f"/challenges/{cid}")
        assert live_page.status_code == 200
        assert "RUNNING" in live_page.text
        sub = pclient.post(
            f"/api/challenges/{cid}/submit",
            json={"flag": "BH{blue_reopen}"},
            headers={"X-CSRF-Token": p_csrf},
        )
        assert sub.status_code == 200 and sub.json()["correct"] is True



