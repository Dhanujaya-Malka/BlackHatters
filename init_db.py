"""
Database initialization and starter seed script for BlackHatters CTF.
Creates all tables, default CTFConfig, initial admin user, and sample challenges (if empty).
"""
import os
from datetime import timedelta
from sqlalchemy import inspect, text
from app.database import Base, engine, SessionLocal
from app.models import CTFConfig, Challenge, Hint, Notification, User, utcnow
from app.services.security import hash_password
from app.services.threat_detector import DEFAULT_CTF_RULES


def init_db():
    print("[*] Initializing database tables...")
    Base.metadata.create_all(bind=engine)
    insp = inspect(engine)
    if "ctf_config" in insp.get_table_names():
        cols = {c["name"] for c in insp.get_columns("ctf_config")}
        if "ctf_rules" not in cols:
            with engine.begin() as conn:
                conn.execute(text("ALTER TABLE ctf_config ADD COLUMN ctf_rules TEXT"))
            print("[+] Migrated ctf_config: added ctf_rules column.")
        if "season_number" not in cols:
            with engine.begin() as conn:
                conn.execute(text("ALTER TABLE ctf_config ADD COLUMN season_number INTEGER NOT NULL DEFAULT 1"))
                conn.execute(text("ALTER TABLE ctf_config ADD COLUMN season_started_at TIMESTAMP"))
                conn.execute(text("ALTER TABLE ctf_config ADD COLUMN season_duration_days INTEGER NOT NULL DEFAULT 45"))
                conn.execute(text("UPDATE ctf_config SET season_started_at = :now WHERE season_started_at IS NULL"), {"now": utcnow()})
            print("[+] Migrated ctf_config: added 45-day scoreboard season columns.")
        if "require_kali_for_challenges" not in cols:
            with engine.begin() as conn:
                conn.execute(text("ALTER TABLE ctf_config ADD COLUMN require_kali_for_challenges BOOLEAN NOT NULL DEFAULT TRUE"))
            print("[+] Migrated ctf_config: added require_kali_for_challenges column.")
    if "users" in insp.get_table_names():
        ucols = {c["name"] for c in insp.get_columns("users")}
        if "is_verified" not in ucols:
            with engine.begin() as conn:
                conn.execute(text("ALTER TABLE users ADD COLUMN is_verified BOOLEAN NOT NULL DEFAULT 1"))
            print("[+] Migrated users: added is_verified column.")
        if "avatar_url" not in ucols:
            with engine.begin() as conn:
                conn.execute(text("ALTER TABLE users ADD COLUMN avatar_url VARCHAR(255)"))
            print("[+] Migrated users: added avatar_url column.")
        if "banner_url" not in ucols:
            with engine.begin() as conn:
                conn.execute(text("ALTER TABLE users ADD COLUMN banner_url VARCHAR(255)"))
            print("[+] Migrated users: added banner_url column.")
        if "suspended_until" not in ucols:
            with engine.begin() as conn:
                conn.execute(text("ALTER TABLE users ADD COLUMN suspended_until TIMESTAMP"))
                conn.execute(text("ALTER TABLE users ADD COLUMN suspension_reason TEXT"))
                conn.execute(text("ALTER TABLE users ADD COLUMN suspension_days INTEGER"))
            print("[+] Migrated users: added temporary suspension columns.")
        if "grace_until" not in ucols:
            with engine.begin() as conn:
                conn.execute(text("ALTER TABLE users ADD COLUMN grace_until TIMESTAMP"))
            print("[+] Migrated users: added grace_until column.")
        if "must_change_password" not in ucols:
            with engine.begin() as conn:
                conn.execute(text("ALTER TABLE users ADD COLUMN must_change_password BOOLEAN NOT NULL DEFAULT FALSE"))
            print("[+] Migrated users: added must_change_password column.")
    if "challenges" in insp.get_table_names():
        ccols = {c["name"] for c in insp.get_columns("challenges")}
        if "expires_at" not in ccols:
            default_exp = utcnow() + timedelta(days=15)
            with engine.begin() as conn:
                conn.execute(text("ALTER TABLE challenges ADD COLUMN expires_at TIMESTAMP"))
                conn.execute(text("UPDATE challenges SET expires_at = :exp WHERE expires_at IS NULL"), {"exp": default_exp})
            print("[+] Migrated challenges: added expires_at (+15 days for existing challenges).")
    if "upcoming_events" in insp.get_table_names():
        ecols = {c["name"] for c in insp.get_columns("upcoming_events")}
        if "entry_fee_lkr" not in ecols:
            with engine.begin() as conn:
                conn.execute(text("ALTER TABLE upcoming_events ADD COLUMN entry_fee_lkr INTEGER NOT NULL DEFAULT 0"))
                conn.execute(text("ALTER TABLE upcoming_events ADD COLUMN min_players INTEGER NOT NULL DEFAULT 0"))
                conn.execute(text("ALTER TABLE upcoming_events ADD COLUMN registration_note TEXT"))
            print("[+] Migrated upcoming_events: added fee, min_players, registration_note columns.")
    print("[+] Database tables ready.")

    db = SessionLocal()
    try:
        config = db.query(CTFConfig).first()
        if not config:
            config = CTFConfig(
                id=1,
                title="BlackHatters CTF",
                user_mode="users",
                is_paused=False,
                is_frozen=False,
                ai_hints_enabled=False,
                ai_hint_cost=5,
                ai_hint_limit_per_user=5,
                ctf_rules=DEFAULT_CTF_RULES,
            )
            db.add(config)
            db.commit()
            print("[+] Seeded default CTFConfig.")
        elif not config.ctf_rules:
            config.ctf_rules = DEFAULT_CTF_RULES
            db.commit()
            print("[+] Populated default CTF rules.")

        admin_user = os.getenv("ADMIN_USERNAME", "admin")
        admin_pass = os.getenv("ADMIN_PASSWORD", "admin123")
        admin = db.query(User).filter(User.username == admin_user).first()
        if not admin:
            admin = User(
                username=admin_user,
                email=f"{admin_user}@blackhatters.local",
                password_hash=hash_password(admin_pass),
                role="admin",
                is_verified=True,
            )
            db.add(admin)
            db.commit()
            print(f"[+] Seeded admin account -> username: {admin_user} | password: {admin_pass}")
            if admin_pass == "admin123":
                print("[!] SECURITY NOTICE: Change the default admin password before deploying!")
        elif not admin.is_verified:
            admin.is_verified = True
            db.commit()

        if db.query(Challenge).count() == 0:
            samples = [
                Challenge(
                    title="Inspect Element",
                    category="Web",
                    description="Developers often forget debug notes inside HTTP headers or HTML responses. Decode the hidden base64 snippet: Qkh7aW5zcGVjdF90aGVfc291cmNlfQ==",
                    points=100,
                    is_dynamic=False,
                    flag="BH{inspect_the_source}",
                    flag_type="static",
                    is_hidden=False,
                    hints=[
                        Hint(content="Base64 strings often end with '=' or '==' padding.", cost=10, order=1),
                    ],
                ),
                Challenge(
                    title="Caesar's Cipher",
                    category="Crypto",
                    description="An intercepted message from a legacy node uses a simple shift of 3: EO{fdhvdu_lv_hdvb}",
                    points=150,
                    is_dynamic=False,
                    flag="BH{caesar_is_easy}",
                    flag_type="case_insensitive",
                    is_hidden=False,
                    hints=[
                        Hint(content="Shift every alphabet character backwards by 3 positions (E -> B).", cost=15, order=1),
                    ],
                ),
                Challenge(
                    title="Magic Bytes",
                    category="Forensics",
                    description="A corrupted PNG header starts with `50 4B 03 04` instead of `89 50 4E 47`. What archive format has those magic bytes? Flag format: BH{format_lowercase}",
                    points=500,
                    is_dynamic=True,
                    initial_points=500,
                    min_points=100,
                    decay=10,
                    flag="BH{zip}",
                    flag_type="case_insensitive",
                    is_hidden=False,
                    hints=[
                        Hint(content="PK stands for Phil Katz — creator of a ubiquitous archive format.", cost=20, order=1),
                    ],
                ),
                Challenge(
                    title="Tailscale Port Recon",
                    category="Network",
                    description="Which default UDP port does WireGuard / Tailscale peer-to-peer mesh traffic listen on? Flag format: BH{port_number}",
                    points=200,
                    is_dynamic=False,
                    flag=r"BH{(41641|51820)}",
                    flag_type="regex",
                    is_hidden=False,
                    hints=[
                        Hint(content="Standard WireGuard uses 51820; Tailscale uses 41641. Both are accepted via regex.", cost=20, order=1),
                    ],
                ),
                Challenge(
                    title="Reverse Signal",
                    category="Misc",
                    description="Reverse this string to retrieve the flag: }esrever_ni_gnihtoN{HB",
                    points=100,
                    is_dynamic=False,
                    flag="BH{Nothing_in_reverse}",
                    flag_type="static",
                    is_hidden=False,
                ),
            ]
            db.add_all(samples)
            db.commit()
            print(f"[+] Seeded {len(samples)} starter practice challenges.")

        if db.query(Notification).count() == 0:
            db.add_all([
                Notification(
                    kind="alert",
                    severity="red",
                    title="RULES OF ENGAGEMENT // PRIVATE LAB",
                    message="Do not attack the scoreboard infrastructure or brute-force flags (rate-limited at 5/min). Keep all testing within target challenges.",
                ),
                Notification(
                    kind="notification",
                    severity="green",
                    title="BLACKHATTERS ARENA ONLINE",
                    message="5 starter challenges deployed across Web, Crypto, Forensics, Network, and Misc. Good luck operators!",
                ),
            ])
            db.commit()
            print("[+] Seeded starter alert and notification.")
    finally:
        db.close()


if __name__ == "__main__":
    init_db()
