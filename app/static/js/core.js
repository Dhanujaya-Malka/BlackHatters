/**
 * BlackHatters CTF // Core Engine + Seamless PJAX Router
 * Keeps background music playing continuously across every route transition without interruption.
 */

window.BH = window.BH || {};

(function (BH) {
  "use strict";

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  BH.reduceMotion = reduceMotion;
  BH.isPjaxNav = false;

  /* ------------------------------------------------------------------------
     Page Lifecycle / Cleanup Hooks (prevents duplicate listeners on PJAX swap)
     ------------------------------------------------------------------------ */
  let pageAbort = new AbortController();
  let cleanupFns = [];

  BH.getPageSignal = function () {
    return pageAbort.signal;
  };

  BH.onCleanup = function (fn) {
    if (typeof fn === "function") cleanupFns.push(fn);
  };

  function runCleanups() {
    pageAbort.abort();
    pageAbort = new AbortController();
    const list = cleanupFns;
    cleanupFns = [];
    list.forEach((fn) => {
      try {
        fn();
      } catch {
        // Ignore teardown errors
      }
    });
  }

  /* ------------------------------------------------------------------------
     CSRF & API Helpers
     ------------------------------------------------------------------------ */
  BH.getCookie = function (name) {
    const parts = document.cookie ? document.cookie.split("; ") : [];
    for (const part of parts) {
      const idx = part.indexOf("=");
      if (idx === -1) continue;
      const k = decodeURIComponent(part.slice(0, idx));
      if (k === name) return decodeURIComponent(part.slice(idx + 1));
    }
    return "";
  };

  BH.getCsrfToken = function () {
    const meta = document.querySelector('meta[name="csrf-token"]');
    return BH.getCookie("bh_csrf") || (meta ? meta.getAttribute("content") : "") || "";
  };

  BH.apiFetch = async function (url, options = {}) {
    const headers = new Headers(options.headers || {});
    headers.set("X-CSRF-Token", BH.getCsrfToken());
    if (!(options.body instanceof FormData) && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }
    const resp = await fetch(url, {
      ...options,
      headers,
      credentials: "same-origin",
    });
    let data = null;
    try {
      data = await resp.json();
    } catch {
      data = null;
    }
    if (!resp.ok) {
      const msg = (data && (data.detail || data.message)) || `Request failed (${resp.status})`;
      throw new Error(msg);
    }
    return data;
  };

  /* ------------------------------------------------------------------------
     Live Alerts & Notifications Polling + Toast Popups
     ------------------------------------------------------------------------ */
  const toastStack = document.getElementById("toast-stack");

  function setBadgeCount(el, count) {
    if (!el) return;
    if (count > 0) {
      el.textContent = String(count);
      el.classList.remove("side-badge-empty");
    } else {
      el.textContent = "0";
      el.classList.add("side-badge-empty");
    }
  }

  function showToast(item) {
    if (!toastStack) return;
    const card = document.createElement("div");
    const sevClass = item.severity === "red" ? "sev-red" : item.severity === "green" ? "sev-green" : "";
    card.className = `toast-item ${sevClass}`;

    const head = document.createElement("div");
    head.className = "toast-head";
    head.style.color = item.severity === "red" ? "var(--red)" : item.severity === "green" ? "var(--green)" : "#ffffff";
    head.textContent = `${item.kind.toUpperCase()} // ${item.title}`;

    const body = document.createElement("div");
    body.className = "toast-body";
    body.textContent = item.message;

    card.append(head, body);
    toastStack.appendChild(card);
    setTimeout(() => card.remove(), 6000);
  }

  async function refreshNotifications(allowToast) {
    if (document.body.getAttribute("data-authenticated") !== "1") return;
    const badgeAlerts = document.getElementById("badge-alerts");
    const badgeNotifs = document.getElementById("badge-notifs");
    const badgeThreats = document.getElementById("badge-threats");
    try {
      const feed = await BH.apiFetch("/api/notifications/feed", { method: "GET" });
      setBadgeCount(badgeAlerts, feed.alerts_unread || 0);
      setBadgeCount(badgeNotifs, feed.notifications_unread || 0);
      setBadgeCount(badgeThreats, feed.threats_unread || 0);

      let seen = [];
      try {
        seen = JSON.parse(sessionStorage.getItem("bh_seen_toasts") || "[]");
      } catch {
        seen = [];
      }

      const freshUnread = (feed.recent || []).filter((i) => !i.is_read && !seen.includes(i.id));
      if (allowToast && freshUnread.length > 0) {
        freshUnread.slice(0, 2).forEach(showToast);
      }

      const allUnreadIds = (feed.recent || []).filter((i) => !i.is_read).map((i) => i.id);
      const merged = Array.from(new Set([...seen, ...allUnreadIds])).slice(-100);
      try {
        sessionStorage.setItem("bh_seen_toasts", JSON.stringify(merged));
      } catch {
        // Ignore storage errors
      }
    } catch (err) {
      if (err && /authentication required/i.test(String(err.message || ""))) {
        document.body.setAttribute("data-authenticated", "0");
      }
    }
  }

  BH.refreshNotifications = refreshNotifications;
  setInterval(() => refreshNotifications(true), 15000);

  /* ------------------------------------------------------------------------
     Chrome Binding (Navbar, Left Sidebar, Logout, Stealth Triggers)
     ------------------------------------------------------------------------ */
  let stealthClicks = 0;
  let stealthTimer = null;

  /* ------------------------------------------------------------------------
     Global Popup Terminal Modal (Available on all logged-in arena pages)
     ------------------------------------------------------------------------ */
  function initArenaTerminal(navRight) {
    const btn = document.getElementById("nav-terminal-btn");
    const modal = document.getElementById("arena-term-modal");
    const backdrop = document.getElementById("arena-term-backdrop");
    const closeBtn = document.getElementById("arena-term-close");
    const output = document.getElementById("arena-term-output");
    const input = document.getElementById("arena-term-input");
    if (!btn || !modal || !output || !input) return;

    const history = [];
    let histIdx = -1;

    const COMMANDS = {
      help: [
        "Available commands:",
        "  help        - Show this command list",
        "  status      - Inspect platform & network node health",
        "  categories  - List active CTF challenge domains",
        "  rules       - View competition rules of engagement",
        "  whoami      - Identify current operator context",
        "  nmap        - Scan local CTF practice subnet",
        "  banner      - Display BlackHatters ASCII banner",
        "  challenges  - Jump to Challenges arena",
        "  scoreboard  - Jump to Scoreboard",
        "  alerts      - Jump to System Alerts",
        "  threats     - Jump to Threats & Warnings",
        "  clear       - Clear terminal history",
      ].join("\n"),
      whoami: "operator@blackhatters // University Offensive & Defensive Security Collective.",
      status: "[OK] FastAPI Engine: ONLINE | DB Schema: VERIFIED | Tailscale Mesh: ACTIVE",
      categories: [
        "[01] WEB       :: SQLi, XSS, CSRF, SSRF, Auth Bypass",
        "[02] CRYPTO    :: RSA, AES, Hash Collisions, Classic Ciphers",
        "[03] FORENSICS :: PCAP Capture, Memory Dumps, Steganography",
        "[04] NETWORK   :: Protocol Analysis, Recon, Service Enum",
        "[05] MISC      :: OSINT, Log Forensics, Logic Puzzles",
      ].join("\n"),
      rules: [
        "1. Single account integrity — no account sharing.",
        "2. Do NOT attack the scoreboard/platform infrastructure.",
        "3. Brute-forcing flags triggers automatic rate-limiting.",
        "4. No flag sharing across competing teams.",
      ].join("\n"),
      nmap: [
        "Starting Nmap 7.95 ( https://nmap.org )",
        "Nmap scan report for ctf.blackhatters.ts.net (100.64.0.10)",
        "PORT     STATE SERVICE  VERSION",
        "8000/tcp open  http     BlackHatters-CTF/2.0 (FastAPI)",
        "Nmap done: 1 IP address (1 host up) scanned in 0.31 seconds",
      ].join("\n"),
      banner: [
        " ____  _        _    ____ _  __  _   _    _  _____ _____ _____ ____  ____  ",
        "| __ )| |      / \\  / ___| |/ / | | | |  / \\|_   _|_   _| ____|  _ \\/ ___| ",
        "|  _ \\| |     / _ \\| |   | ' /  | |_| | / _ \\ | |   | | |  _| | |_) \\___ \\ ",
        "| |_) | |___ / ___ \\ |___| . \\  |  _  |/ ___ \\| |   | | | |___|  _ < ___) |",
        "|____/|_____/_/   \\_\\____|_|\\_\\ |_| |_/_/   \\_\\_|   |_| |_____|_| \\_\\____/ ",
      ].join("\n"),
    };

    const NAV_CMDS = {
      challenges: "/challenges",
      scoreboard: "/scoreboard",
      alerts: "/alerts",
      threats: "/threats",
      profile: "/profile",
    };

    function openTerm() {
      modal.classList.remove("hidden");
      btn.classList.add("active");
      if (navRight) navRight.classList.remove("open");
      setTimeout(() => input.focus(), 40);
    }

    function closeTerm() {
      modal.classList.add("hidden");
      btn.classList.remove("active");
    }

    function appendRow(text, isCmd, isBanner) {
      const inputRow = input.parentElement;
      if (isCmd) {
        const div = document.createElement("div");
        div.className = "term-line";
        const pr = document.createElement("span");
        pr.className = "prompt";
        pr.textContent = "operator@blackhatters:~$ ";
        const cm = document.createElement("span");
        cm.textContent = text;
        div.appendChild(pr);
        div.appendChild(cm);
        output.insertBefore(div, inputRow);
      } else {
        const pre = document.createElement("pre");
        pre.className = "term-line" + (isBanner ? "" : " muted");
        pre.style.fontFamily = "inherit";
        pre.style.margin = "4px 0 12px";
        if (isBanner) {
          pre.style.fontSize = "0.7rem";
          pre.style.lineHeight = "1.15";
          pre.style.overflowX = "auto";
          pre.style.whiteSpace = "pre";
          pre.style.color = "#ffffff";
        }
        pre.textContent = text;
        output.insertBefore(pre, inputRow);
      }
      output.scrollTop = output.scrollHeight;
    }

    function runCmd(raw) {
      const cmd = (raw || "").trim();
      if (!cmd) return;
      const lower = cmd.toLowerCase();
      history.unshift(cmd);
      histIdx = -1;

      if (lower === "clear") {
        const inputRow = input.parentElement;
        Array.from(output.children).forEach((el) => {
          if (el !== inputRow) el.remove();
        });
        input.value = "";
        return;
      }

      appendRow(cmd, true, false);
      input.value = "";

      if (lower === "exit" || lower === "quit") {
        closeTerm();
        return;
      }
      if (Object.prototype.hasOwnProperty.call(NAV_CMDS, lower)) {
        appendRow(`Navigating to ${NAV_CMDS[lower]}...`, false, false);
        closeTerm();
        BH.navigate(NAV_CMDS[lower]);
        return;
      }
      if (Object.prototype.hasOwnProperty.call(COMMANDS, lower)) {
        appendRow(COMMANDS[lower], false, lower === "banner");
      } else {
        appendRow(`bash: ${cmd}: command not found. Type 'help' for commands.`, false, false);
      }
    }

    btn.addEventListener("click", () => {
      if (modal.classList.contains("hidden")) openTerm();
      else closeTerm();
    });
    if (backdrop) backdrop.addEventListener("click", closeTerm);
    if (closeBtn) closeBtn.addEventListener("click", closeTerm);

    output.addEventListener("click", () => input.focus());

    modal.querySelectorAll(".term-pill[data-arena-cmd]").forEach((pill) => {
      pill.addEventListener("click", (e) => {
        e.stopPropagation();
        runCmd(pill.getAttribute("data-arena-cmd"));
        input.focus();
      });
    });

    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        runCmd(input.value);
      } else if (e.key === "ArrowUp") {
        if (histIdx + 1 < history.length) {
          histIdx += 1;
          input.value = history[histIdx];
        }
        e.preventDefault();
      } else if (e.key === "ArrowDown") {
        if (histIdx > 0) {
          histIdx -= 1;
          input.value = history[histIdx];
        } else {
          histIdx = -1;
          input.value = "";
        }
        e.preventDefault();
      } else if (e.key === "Escape") {
        closeTerm();
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !modal.classList.contains("hidden")) {
        closeTerm();
      }
    });
  }

  function bindChrome() {
    const menuToggle = document.getElementById("menu-toggle");
    const navRight = document.getElementById("nav-right");
    const arenaNav = document.getElementById("arena-nav");

    if (menuToggle && navRight) {
      menuToggle.addEventListener("click", () => {
        navRight.classList.toggle("open");
      });
    }

    if (arenaNav) {
      const curPath = window.location.pathname;
      arenaNav.querySelectorAll("a[href]").forEach((lnk) => {
        lnk.classList.toggle("active", lnk.getAttribute("href") === curPath);
      });
    }

    initArenaTerminal(navRight);

    const logoutBtn = document.getElementById("btn-logout");
    if (logoutBtn) {
      logoutBtn.addEventListener("click", async () => {
        try {
          await BH.apiFetch("/api/auth/logout", { method: "POST" });
        } catch {
          // Proceed home anyway
        }
        BH.navigate("/");
      });
    }

    const gatePath = document.body.getAttribute("data-gate-path") || "/gate";
    const brandLogo = document.getElementById("brand-logo");
    if (brandLogo) {
      brandLogo.addEventListener("click", (e) => {
        stealthClicks += 1;
        clearTimeout(stealthTimer);
        if (stealthClicks >= 3) {
          e.preventDefault();
          stealthClicks = 0;
          BH.navigate(gatePath);
        } else {
          stealthTimer = setTimeout(() => {
            stealthClicks = 0;
          }, 1200);
        }
      });
    }

    const stealthBadge = document.getElementById("stealth-badge");
    if (stealthBadge) {
      stealthBadge.addEventListener("dblclick", () => {
        BH.navigate(gatePath);
      });
    }

    refreshNotifications(false);
    updateSphereVisibility();
    updateProgress();
  }

  /* Global Ctrl + Shift + L shortcut for hidden gate */
  window.addEventListener("keydown", (e) => {
    if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "l") {
      e.preventDefault();
      const gatePath = document.body.getAttribute("data-gate-path") || "/gate";
      BH.navigate(gatePath);
    }
  });

  /* ------------------------------------------------------------------------
     Seamless PJAX Navigation (Zero audio interruption across routes)
     ------------------------------------------------------------------------ */
  function loadPageScripts(scriptUrls) {
    return scriptUrls.reduce((chain, src) => {
      return chain.then(
        () =>
          new Promise((resolve) => {
            const s = document.createElement("script");
            s.src = src + (src.includes("?") ? "&" : "?") + "t=" + Date.now();
            s.onload = resolve;
            s.onerror = resolve;
            document.body.appendChild(s);
          })
      );
    }, Promise.resolve());
  }

  BH.navigate = async function (url, pushState = true) {
    try {
      const resp = await fetch(url, {
        credentials: "same-origin",
        headers: { "X-Requested-With": "BH-PJAX" },
      });
      const contentType = resp.headers.get("content-type") || "";
      if (!contentType.includes("text/html")) {
        window.location.href = url;
        return;
      }

      const html = await resp.text();
      const doc = new DOMParser().parseFromString(html, "text/html");

      const newContent = doc.getElementById("page-content");
      const newNav = doc.getElementById("top-navbar");
      if (!newContent || !newNav) {
        window.location.href = url;
        return;
      }

      runCleanups();
      BH.isPjaxNav = true;

      document.title = doc.title;
      document.body.className = doc.body.className;
      document.body.setAttribute("data-page", doc.body.getAttribute("data-page") || "inner");
      document.body.setAttribute("data-authenticated", doc.body.getAttribute("data-authenticated") || "0");
      document.body.setAttribute("data-gate-path", doc.body.getAttribute("data-gate-path") || "/gate");

      const newCsrf = doc.querySelector('meta[name="csrf-token"]');
      const curCsrf = document.querySelector('meta[name="csrf-token"]');
      if (newCsrf && curCsrf) {
        curCsrf.setAttribute("content", newCsrf.getAttribute("content") || "");
      }

      const curNav = document.getElementById("top-navbar");
      if (curNav) curNav.replaceWith(newNav);

      const curSidebar = document.getElementById("left-sidebar");
      const newSidebar = doc.getElementById("left-sidebar");
      if (curSidebar) curSidebar.remove();
      if (newSidebar) {
        const navNow = document.getElementById("top-navbar");
        if (navNow && navNow.parentNode) {
          navNow.parentNode.insertBefore(newSidebar, navNow.nextSibling);
        }
      }

      // Ensure boot overlay doesn't trap PJAX transitions
      const existingBoot = document.getElementById("boot");
      if (existingBoot) existingBoot.remove();

      const curContent = document.getElementById("page-content");
      curContent.innerHTML = newContent.innerHTML;

      const scriptContainer = doc.getElementById("page-scripts");
      const scriptsToRun = scriptContainer
        ? Array.from(scriptContainer.querySelectorAll("script[src]")).map((s) => s.getAttribute("src"))
        : [];

      const finalUrl = resp.url || url;
      if (pushState) {
        window.history.pushState({ pjax: true }, "", finalUrl);
      }

      bindChrome();
      await loadPageScripts(scriptsToRun);

      const parsedUrl = new URL(finalUrl, window.location.origin);
      if (parsedUrl.hash) {
        const target = document.querySelector(parsedUrl.hash);
        if (target) target.scrollIntoView({ behavior: "smooth" });
      } else {
        window.scrollTo({ top: 0, behavior: "instant" });
      }
    } catch {
      window.location.href = url;
    }
  };

  document.addEventListener("click", (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
      return;
    }
    const anchor = e.target.closest("a[href]");
    if (!anchor) return;
    if (anchor.hasAttribute("download") || anchor.target === "_blank") return;

    const rawHref = anchor.getAttribute("href") || "";
    if (!rawHref) return;

    const targetUrl = new URL(anchor.href, window.location.origin);
    if (targetUrl.origin !== window.location.origin) return;
    if (targetUrl.pathname.startsWith("/api/") || targetUrl.pathname.startsWith("/admin/export/") || targetUrl.pathname.startsWith("/media/")) {
      return;
    }

    // Same-page hash link: scroll smoothly and reveal target immediately
    if (targetUrl.pathname === window.location.pathname && targetUrl.hash) {
      const el = document.querySelector(targetUrl.hash);
      if (el) {
        e.preventDefault();
        document.querySelectorAll(".reveal").forEach((r) => r.classList.add("active"));
        el.scrollIntoView({ behavior: "smooth", block: "start" });
        const navRight = document.getElementById("nav-right");
        if (navRight) navRight.classList.remove("open");
        if (targetUrl.hash === "#terminal") {
          setTimeout(() => {
            const ti = document.getElementById("term-input");
            if (ti) ti.focus({ preventScroll: true });
          }, 420);
        }
      }
      return;
    }

    e.preventDefault();
    BH.navigate(targetUrl.pathname + targetUrl.search + targetUrl.hash);
  });

  window.addEventListener("popstate", () => {
    BH.navigate(window.location.pathname + window.location.search + window.location.hash, false);
  });

  /* ------------------------------------------------------------------------
     Scroll Progress Bar & Cursor Glow
     ------------------------------------------------------------------------ */
  const progressBar = document.getElementById("progress");
  function updateProgress() {
    if (!progressBar) return;
    const h = document.documentElement;
    const denom = Math.max(1, h.scrollHeight - h.clientHeight);
    progressBar.style.width = `${(window.scrollY / denom) * 100}%`;
  }
  window.addEventListener("scroll", updateProgress, { passive: true });

  const glow = document.getElementById("glow");
  if (glow && !reduceMotion) {
    window.addEventListener("mousemove", (e) => {
      glow.style.left = `${e.clientX}px`;
      glow.style.top = `${e.clientY}px`;
    });
  }

  /* ------------------------------------------------------------------------
     3D Pulsing Cyber Sphere
     ------------------------------------------------------------------------ */
  const canvas = document.getElementById("cyber-canvas");
  let sphereWidth = window.innerWidth;
  let sphereHeight = window.innerHeight;

  function updateSphereVisibility() {
    if (!canvas) return;
    const pageId = document.body.getAttribute("data-page");
    if (pageId === "gate") {
      canvas.style.display = "none";
      return;
    }
    canvas.style.display = "block";
    if (pageId !== "landing") {
      canvas.style.opacity = "0.24";
      return;
    }
    const mobileDim = sphereWidth < 768 ? 0.42 : 1;
    const r = Math.min(window.scrollY / Math.max(1, window.innerHeight), 1);
    canvas.style.opacity = String((1 - r * 0.72) * mobileDim);
  }

  if (canvas) {
    const ctx = canvas.getContext("2d");

    function resizeSphere() {
      sphereWidth = canvas.width = window.innerWidth;
      sphereHeight = canvas.height = window.innerHeight;
      updateSphereVisibility();
    }
    window.addEventListener("resize", resizeSphere);
    window.addEventListener("scroll", updateSphereVisibility, { passive: true });
    resizeSphere();

    const N = 115;
    const pts = [];
    const gr = (1 + Math.sqrt(5)) / 2;
    for (let i = 0; i < N; i++) {
      const t = (2 * Math.PI * i) / gr;
      const p = Math.acos(1 - (2 * (i + 0.5)) / N);
      pts.push({
        x: Math.cos(t) * Math.sin(p),
        y: Math.sin(t) * Math.sin(p),
        z: Math.cos(p),
      });
    }

    let rotX = 0;
    let rotY = 0;
    let tX = 0;
    let tY = 0;
    let pulseT = 0;

    window.addEventListener("mousemove", (e) => {
      tY = (e.clientX / Math.max(1, sphereWidth) - 0.5) * 1.4;
      tX = -(e.clientY / Math.max(1, sphereHeight) - 0.5) * 1.4;
    });

    function animate() {
      if (!document.hidden && canvas.style.display !== "none") {
        ctx.clearRect(0, 0, sphereWidth, sphereHeight);
        rotY += (reduceMotion ? 0.0005 : 0.003) + (tY - rotY) * 0.02;
        rotX += (tX - rotX) * 0.02;
        pulseT += 0.012;

        const R =
          (sphereWidth >= 768
            ? Math.min(sphereWidth * 0.25, sphereHeight * 0.34)
            : Math.min(sphereWidth, sphereHeight) * 0.32) *
          (1 + Math.sin(pulseT) * 0.015);
        const cx = sphereWidth >= 768 ? sphereWidth * 0.73 : sphereWidth * 0.5;
        const cy = sphereWidth >= 768 ? sphereHeight * 0.53 : sphereHeight * 0.58;
        const cX = Math.cos(rotX);
        const sX = Math.sin(rotX);
        const cY = Math.cos(rotY);
        const sY = Math.sin(rotY);

        const pr = pts.map(({ x, y, z }) => {
          const x1 = x * cY - z * sY;
          const z1 = z * cY + x * sY;
          const y2 = y * cX - z1 * sX;
          const z2 = z1 * cX + y * sX;
          const p = 600 / (600 - z2 * R);
          return { x: cx + x1 * R * p, y: cy + y2 * R * p, z: z2, s: p };
        });

        const maxDistSq = 7225; // 85^2
        ctx.lineWidth = 0.8;
        for (let i = 0; i < pr.length; i++) {
          const pi = pr[i];
          for (let j = i + 1; j < pr.length; j++) {
            const pj = pr[j];
            const dx = pi.x - pj.x;
            const dy = pi.y - pj.y;
            const d2 = dx * dx + dy * dy;
            if (d2 < maxDistSq) {
              const d = Math.sqrt(d2);
              const a = (1 - d / 85) * (((pi.z + pj.z) / 2 + 1) / 2) * 0.44;
              ctx.strokeStyle = `rgba(255,255,255,${a.toFixed(2)})`;
              ctx.beginPath();
              ctx.moveTo(pi.x, pi.y);
              ctx.lineTo(pj.x, pj.y);
              ctx.stroke();
            }
          }
        }

        for (let i = 0; i < pr.length; i++) {
          const p = pr[i];
          const hot = !reduceMotion && Math.sin(pulseT * 2 + i) > 0.97;
          ctx.fillStyle = hot
            ? "#ffffff"
            : `rgba(255,255,255,${Math.max(0.15, (p.z + 1) / 2).toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(p.x, p.y, Math.max(1.2, p.s * (hot ? 3.2 : 2.1)), 0, Math.PI * 2);
          ctx.fill();
        }
      }
      requestAnimationFrame(animate);
    }

    animate();
  }

  bindChrome();
})(window.BH);
