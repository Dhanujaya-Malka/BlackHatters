# BlackHatters CTF — Docker & Tailscale Deployment Guide

Designed to run reliably on a **2 GB RAM Linux VPS / lab server** inside a **private Tailscale mesh** (zero public internet exposure).

---

## 1. Prerequisites on the Host Server
- Docker & Docker Compose v2 (`docker compose version`)
- Tailscale installed and authenticated (`tailscale status`)
- Firewall (`ufw` / `iptables`) blocking public inbound traffic on ports `8000` and `5432`.

---

## 2. Configure Secrets & Environment

1. Copy `.env.example` to `.env`:
   ```bash
   cp .env.example .env
   ```

2. Generate a strong 64-character random `SECRET_KEY`:
   ```bash
   openssl rand -hex 32
   ```
   Paste it into `.env`:
   ```env
   DEBUG=false
   SECRET_KEY="<your-generated-64-hex-string>"
   HIDDEN_LOGIN_PATH="/gate"
   CTF_MODE="users"
   ```

3. Set PostgreSQL credentials and Tailscale bind IP (e.g. export or add to `.env`):
   ```bash
   # Get this server's Tailscale IPv4 address (100.x.y.z)
   tailscale ip -4
   ```
   Set `BIND_HOST=<tailscale-ipv4>` (or leave `127.0.0.1` and use `tailscale serve`).

4. **(Optional) AI Hint Assistant:**
   Add your Anthropic API key in `.env`:
   ```env
   ANTHROPIC_API_KEY="sk-ant-..."
   ```
   Leave empty if not using AI hints.

---

## 3. Launch with Docker Compose (2 GB RAM Budget)

Total memory limits configured in `docker-compose.yml`:
- `postgres:16-alpine` (`db`): capped at **512 MB**
- `blackhatters_ctf` (`app`, single async Uvicorn worker): capped at **768 MB**
- Combined peak footprint: **~350–600 MB RAM**, leaving >1 GB headroom for OS & Tailscale!

Build and start in detached mode:
```bash
BIND_HOST=$(tailscale ip -4) POSTGRES_PASSWORD=$(openssl rand -hex 16) docker compose up -d --build
```
*(Save the `POSTGRES_PASSWORD` inside `.env` so restarts keep the same DB credentials!)*

Check container health:
```bash
docker compose ps
docker compose logs -f app
```

---

## 4. Recommended Tailscale Access Patterns

### Option A: Tailscale HTTPS Reverse Proxy (`tailscale serve`) — Recommended
Keep `BIND_HOST=127.0.0.1` in `docker-compose.yml`, set `COOKIE_SECURE=true` in `.env`, and run:
```bash
sudo tailscale serve --bg 8000
```
Teammates access `https://<machine-name>.<tailnet-name>.ts.net` with automatic valid TLS certificates across the private tailnet!

### Option B: Direct Tailscale IP Binding
Bind directly to your Tailscale IP (`BIND_HOST=100.x.y.z`, `COOKIE_SECURE=false`) and access `http://100.x.y.z:8000`.

---

## 5. First-Time Admin Setup
1. Open the platform URL in your browser. You will see the public **BlackHatters Cybersecurity** site (stealth mode — no visible login buttons).
2. Enter the **Hidden Access Gate** via any of:
   - Typing `login` in the Interactive Terminal (`/#terminal`)
   - Pressing `Ctrl + Shift + L`
   - Triple-clicking the hexagon logo in the navbar
   - Navigating directly to `/gate` (or your custom `HIDDEN_LOGIN_PATH`)
3. Sign in with `admin` / `admin123` (or your `ADMIN_PASSWORD` env var), immediately go to **Admin -> Users & Teams**, and change the admin password using **Reset PW**!
