/**
 * BlackHatters // Alerts, Upcoming Events Countdown & Categorized Feed (CSP-safe)
 */

(function (BH) {
  "use strict";

  const tabsEl = document.getElementById("alerts-tabs");
  const groupsEl = document.getElementById("alerts-groups");

  /* 1. Live Event Countdowns */
  function updateCountdowns() {
    document.querySelectorAll(".ev-cd[data-t]").forEach((el) => {
      const s = Math.max(0, Math.floor((new Date(el.dataset.t).getTime() - Date.now()) / 1000));
      const parts = [
        ["Days", Math.floor(s / 86400)],
        ["Hours", Math.floor((s % 86400) / 3600)],
        ["Min", Math.floor((s % 3600) / 60)],
        ["Sec", s % 60],
      ];
      el.innerHTML = parts
        .map(
          (x) =>
            `<div><b>${String(x[1]).padStart(2, "0")}</b><span>${x[0]}</span></div>`
        )
        .join("");
    });
  }

  if (document.querySelector(".ev-cd[data-t]")) {
    updateCountdowns();
    const cdTimer = setInterval(updateCountdowns, 1000);
    if (BH && BH.onCleanup) BH.onCleanup(() => clearInterval(cdTimer));
  }

  /* 2. Black Hatters CTF Event Spot Toggle */
  const regBtn = document.getElementById("ev-reg-btn");
  if (regBtn) {
    let spotsTaken = 38;
    const cap = 60;
    let isReg = false;
    const stackCols = ["#1f9d63", "#5b6cff", "#d14b64", "#a05bd6", "#d08a2e"];
    const stackNames = ["D", "C", "A", "Y", "G"];

    function renderEventReg() {
      const rc = document.getElementById("ev-rc");
      const pbar = document.getElementById("ev-pbar");
      const left = document.getElementById("ev-left");
      const stack = document.getElementById("ev-stack");
      if (rc) rc.innerHTML = `${spotsTaken}<small>of ${cap} spots</small>`;
      if (pbar) pbar.style.width = `${Math.round((spotsTaken / cap) * 100)}%`;
      if (left) left.textContent = `${cap - spotsTaken} spots left`;
      if (stack) {
        stack.innerHTML =
          stackNames
            .map((ch, idx) => `<span style="background:${stackCols[idx]}">${ch}</span>`)
            .join("") + `<span class="more">+${spotsTaken - 5}</span>`;
      }
      regBtn.textContent = isReg ? "You are registered" : "Register now";
      regBtn.className = `ev-reg${isReg ? " done" : ""}`;
    }

    regBtn.addEventListener("click", () => {
      isReg = !isReg;
      spotsTaken += isReg ? 1 : -1;
      renderEventReg();
    });
    renderEventReg();
  }

  /* 3. Categorized Alerts (Merging Backend Alerts + Structured Categories) */
  if (!tabsEl || !groupsEl) return;

  function esc(str) {
    const d = document.createElement("div");
    d.textContent = String(str || "");
    return d.innerHTML;
  }

  const categories = [
    { k: "login", n: "Login details", d: "Sign-ins, failed attempts and new devices" },
    { k: "ai", n: "AI detection", d: "Solves and write-ups that look AI-generated" },
    { k: "sus", n: "Suspend", d: "Suspended accounts and appeals" },
  ];

  const sevMap = {
    red: "Critical",
    crit: "Critical",
    warn: "Warning",
    info: "Info",
    green: "Success",
    ok: "Success",
    white: "Info",
  };

  const sevClassMap = {
    red: "sev-red",
    crit: "sev-red",
    warn: "sev-warn",
    info: "sev-info",
    green: "sev-green",
    ok: "sev-green",
    white: "sev-info",
  };

  function classifyAlert(title, message) {
    const text = `${title} ${message}`.toUpperCase();
    if (text.includes("SUSPEND") || text.includes("BAN") || text.includes("ADMIN") || text.includes("RULE")) {
      return "sus";
    }
    if (text.includes("AI") || text.includes("BOT") || text.includes("AGENT") || text.includes("WRITE-UP") || text.includes("SCAN")) {
      return "ai";
    }
    return "login";
  }

  function formatAlertTime(iso) {
    if (!iso) return "Live";
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return "Live";
    const diffSec = Math.max(0, Math.floor((Date.now() - dt.getTime()) / 1000));
    let rel = "";
    if (diffSec < 60) rel = "Just now";
    else if (diffSec < 3600) rel = `${Math.floor(diffSec / 60)} min ago`;
    else if (diffSec < 86400) rel = `${Math.floor(diffSec / 3600)} hr ago`;
    else rel = `${Math.floor(diffSec / 86400)}d ago`;
    const localStr = dt.toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
    return `${rel} · ${localStr}`;
  }

  let backendAlerts = [];
  const seedEl = document.getElementById("alerts-seed");
  if (seedEl) {
    try {
      const raw = JSON.parse(seedEl.textContent || "[]");
      backendAlerts = raw
        .map((it) => ({
          id: it.id,
          ts: Date.parse(it.created_at || "") || 0,
          c: classifyAlert(it.title, it.message),
          s: it.severity === "red" ? "crit" : it.severity === "green" ? "ok" : "info",
          t: it.title,
          d: it.message,
          m: formatAlertTime(it.created_at),
          a: "Review",
          r: it.is_read ? 1 : 0,
        }))
        .sort((a, b) => b.ts - a.ts);
    } catch {
      backendAlerts = [];
    }
  }

  const sampleAlerts = [
    {
      c: "login",
      s: "crit",
      t: "Brute-force attempt detected",
      d: "42 failed logins on the admin account within 60 seconds. The source IP has been rate-limited.",
      m: "10.0.2.15 · 2 min ago",
      a: "Block IP",
      r: 0,
    },
    {
      c: "login",
      s: "info",
      t: "Login from a new device",
      d: "Castiel signed in from a new browser (Firefox on Kali Linux).",
      m: "Castiel · 21 min ago",
      a: "View session",
      r: 0,
    },
    {
      c: "login",
      s: "warn",
      t: "Login from a new location",
      d: "yashodhana signed in from a different country than usual.",
      m: "yashodhana · 1 h ago",
      a: "Review login",
      r: 1,
    },
    {
      c: "ai",
      s: "crit",
      t: "Write-up flagged as AI-generated",
      d: "The write-up for Crypto-02 scored 94% on the AI detector. Wording and structure match known model output.",
      m: "GrayWolf · 12 min ago",
      a: "Review write-up",
      r: 0,
    },
    {
      c: "ai",
      s: "warn",
      t: "Solve speed looks unusual",
      d: "Web-05 was solved in 41 seconds, far below the median of 18 minutes.",
      m: "DhanuX · 47 min ago",
      a: "Review solve",
      r: 0,
    },
    {
      c: "ai",
      s: "info",
      t: "Pasted flag pattern",
      d: "Three flags were submitted within one second of each other, which suggests a script or bot.",
      m: "admin · 2 h ago",
      a: "View log",
      r: 1,
    },
    {
      c: "sus",
      s: "crit",
      t: "Account auto-suspended",
      d: "GrayWolf was suspended after 20 wrong flag submissions and one AI detection hit.",
      m: "GrayWolf · 8 min ago",
      a: "Reinstate",
      r: 0,
    },
    {
      c: "sus",
      s: "warn",
      t: "Suspension appeal received",
      d: "yashodhana asked for a review of the suspension from Nov 28.",
      m: "yashodhana · 3 h ago",
      a: "Open appeal",
      r: 0,
    },
    {
      c: "sus",
      s: "ok",
      t: "Suspension lifted",
      d: "Castiel's account was reinstated after review.",
      m: "Admin · Yesterday",
      a: "Details",
      r: 1,
    },
  ];

  const alertsData = backendAlerts.length > 0 ? backendAlerts : sampleAlerts;
  let activeCat = "all";

  function unreadCount(catKey) {
    return alertsData.filter((x) => x.c === catKey && !x.r).length;
  }

  function renderTabs() {
    const totalUnread = alertsData.filter((x) => !x.r).length;
    tabsEl.innerHTML =
      `<button type="button" class="tab-btn${activeCat === "all" ? " active" : ""}" data-k="all">All <em>${totalUnread}</em></button>` +
      categories
        .map(
          (c) =>
            `<button type="button" class="tab-btn${activeCat === c.k ? " active" : ""}" data-k="${c.k}">${esc(c.n)} <em>${unreadCount(c.k)}</em></button>`
        )
        .join("") +
      `<button type="button" class="btn btn-secondary btn-sm al-mark" id="btn-mark-read">Mark all as read</button>`;
  }

  function renderGroups() {
    groupsEl.innerHTML = categories
      .filter((c) => activeCat === "all" || activeCat === c.k)
      .map((c) => {
        const list = alertsData
          .map((x, idx) => ({ x, idx }))
          .filter((o) => o.x.c === c.k);
        const cardsHtml = list.length
          ? list
              .map(({ x, idx }) => {
                const sevCls = sevClassMap[x.s] || "sev-info";
                const sevLabel = sevMap[x.s] || "Info";
                return `
                  <article class="al-card ${sevCls}${x.r ? " read" : ""}">
                    <div class="al-k"></div>
                    <div>
                      <div class="al-top">
                        <span class="al-dot"></span>
                        <span class="al-tag">${esc(sevLabel)}</span>
                        <span class="al-title">${esc(x.t)}</span>
                      </div>
                      <p class="al-desc">${esc(x.d)}</p>
                      <div class="al-meta">${esc(x.m)}</div>
                    </div>
                    <div class="al-act">
                      <button type="button" class="btn btn-primary btn-sm" data-act="pri" data-i="${idx}">${esc(x.a)}</button>
                      <button type="button" class="btn btn-secondary btn-sm" data-act="read" data-i="${idx}">${x.r ? "Mark unread" : "Acknowledge"}</button>
                      <button type="button" class="btn btn-secondary btn-sm" data-act="del" data-i="${idx}">Dismiss</button>
                    </div>
                  </article>
                `;
              })
              .join("")
          : `<div class="al-empty">No alerts in this category.</div>`;

        return `
          <section class="al-grp">
            <div class="al-gh">
              <h3>${esc(c.n)}</h3>
              <span>${esc(c.d)}</span>
            </div>
            <div class="al-list">${cardsHtml}</div>
          </section>
        `;
      })
      .join("");
  }

  function renderAll() {
    renderTabs();
    renderGroups();
  }

  tabsEl.addEventListener("click", async (e) => {
    const btn = e.target.closest("button");
    if (!btn) return;
    if (btn.id === "btn-mark-read") {
      alertsData.forEach((x) => {
        x.r = 1;
      });
      renderAll();
      try {
        await BH.apiFetch("/api/notifications/read-all", {
          method: "POST",
          body: JSON.stringify({ kind: "alert" }),
        });
        if (BH.refreshNotifications) BH.refreshNotifications(false);
      } catch {
        // Keep UI responsive
      }
      return;
    }
    const k = btn.getAttribute("data-k");
    if (k) {
      activeCat = k;
      renderAll();
    }
  });

  groupsEl.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-act]");
    if (!btn) return;
    const act = btn.getAttribute("data-act");
    const idx = Number(btn.getAttribute("data-i"));
    if (!Number.isInteger(idx) || idx < 0 || idx >= alertsData.length) return;

    if (act === "read") {
      alertsData[idx].r = alertsData[idx].r ? 0 : 1;
      renderAll();
    } else if (act === "del") {
      alertsData.splice(idx, 1);
      renderAll();
    } else if (act === "pri") {
      alertsData[idx].r = 1;
      renderAll();
    }
  });

  renderAll();
})(window.BH);
