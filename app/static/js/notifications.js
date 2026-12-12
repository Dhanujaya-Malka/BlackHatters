/**
 * BlackHatters // Alerts, Upcoming Events Countdown & Categorized Feed (CSP-safe)
 */

(function (BH) {
  "use strict";

  const tabsEl = document.getElementById("alerts-tabs");
  const groupsEl = document.getElementById("alerts-groups");

  /* 1. Live Event Countdowns */
  function parseCountdownTarget(raw) {
    const text = String(raw || "").trim();
    if (!text) return NaN;
    const m = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?/);
    if (m) {
      let month = Number(m[2]);
      let day = Number(m[3]);
      if (month > 12 && day >= 1 && day <= 12) {
        const swapped = day;
        day = month;
        month = swapped;
      }
      const normalized =
        `${m[1]}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}` +
        `T${m[4] || "00"}:${m[5] || "00"}:${m[6] || "00"}`;
      return new Date(normalized).getTime();
    }
    return new Date(text).getTime();
  }

  function updateCountdowns() {
    document.querySelectorAll(".ev-cd[data-t]").forEach((el) => {
      const ts = parseCountdownTarget(el.dataset.t);
      const s = Number.isFinite(ts) ? Math.max(0, Math.floor((ts - Date.now()) / 1000)) : 0;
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

  /* 2. Real Event Registration & Confirmation Popup */
  const stackCols = ["#1f9d63", "#5b6cff", "#d14b64", "#a05bd6", "#d08a2e"];

  function parseRegistrants(raw) {
    try {
      const parsed = JSON.parse(raw || "[]");
      return Array.isArray(parsed) ? parsed.map((x) => String(x || "")) : [];
    } catch {
      return [];
    }
  }

  function renderEventCard(card) {
    const filled = Math.max(0, Number(card.dataset.filled || 0) || 0);
    const total = Math.max(1, Number(card.dataset.total || 1) || 1);
    const minp = Math.max(0, Number(card.dataset.minp || 0) || 0);
    const isReg = card.dataset.reg === "1";
    const left = Math.max(0, total - filled);
    const pct = Math.min(100, Math.round((filled / total) * 100));
    const hasTeamSlots = Boolean(card.querySelector(".ev-slots"));
    const registrants = parseRegistrants(card.dataset.registrants);

    const rc = card.querySelector(".ev-rc");
    const pbar = card.querySelector(".ev-pbar");
    const leftEl = card.querySelector(".ev-left");
    const stack = card.querySelector(".ev-stack");
    const minBadge = card.querySelector(".ev-pill.min");
    const regBtn = card.querySelector("[data-ev-reg]");

    if (rc) rc.innerHTML = `${filled}<small>of ${total} ${hasTeamSlots ? "team spots filled" : "spots"}</small>`;
    if (pbar) pbar.style.width = `${pct}%`;
    if (leftEl) leftEl.textContent = `${left} ${left === 1 ? "spot" : "spots"} left`;
    if (minBadge && minp > 0) {
      const met = filled >= minp;
      minBadge.classList.toggle("met", met);
      minBadge.textContent = met
        ? `Minimum ${minp} players reached (${filled}/${minp}) ✓`
        : `Min ${minp} players required (${filled}/${minp})`;
    }
    if (stack) {
      if (registrants.length === 0) {
        stack.innerHTML = "";
      } else {
        const shown = registrants.slice(0, 5);
        const extra = registrants.length - shown.length;
        stack.innerHTML =
          shown
            .map(
              (name, idx) =>
                `<span title="${name.replace(/"/g, "&quot;")}" style="background:${stackCols[idx % stackCols.length]}">${(name[0] || "?").toUpperCase()}</span>`
            )
            .join("") + (extra > 0 ? `<span class="more">+${extra}</span>` : "");
      }
    }
    if (regBtn) {
      if (isReg) {
        regBtn.textContent = "Registered ✓";
        regBtn.className = "ev-reg done";
        regBtn.disabled = false;
      } else if (left <= 0) {
        regBtn.textContent = "Full";
        regBtn.className = "ev-reg";
        regBtn.disabled = true;
      } else {
        regBtn.textContent = "Register now";
        regBtn.className = "ev-reg";
        regBtn.disabled = false;
      }
    }
  }

  document.querySelectorAll(".ev[data-event-id]").forEach(renderEventCard);

  const regModal = document.getElementById("ev-reg-modal");
  if (regModal) {
    const mTitle = document.getElementById("ev-m-title");
    const mDate = document.getElementById("ev-m-date");
    const mDetails = document.getElementById("ev-m-details");
    const mAgreeWrap = document.getElementById("ev-m-agree-wrap");
    const mAgree = document.getElementById("ev-m-agree");
    const mAgreeText = document.getElementById("ev-m-agree-text");
    const mErr = document.getElementById("ev-m-err");
    const mConfirm = document.getElementById("ev-m-confirm");
    const mCancel = document.getElementById("ev-m-cancel");
    const mClose = document.getElementById("ev-m-close");
    let activeCard = null;
    let busy = false;

    function showErr(msg) {
      if (!mErr) return;
      if (msg) {
        mErr.textContent = msg;
        mErr.hidden = false;
      } else {
        mErr.textContent = "";
        mErr.hidden = true;
      }
    }

    function escModal(v) {
      const d = document.createElement("div");
      d.textContent = String(v == null ? "" : v);
      return d.innerHTML;
    }

    function closeModal() {
      regModal.classList.remove("open");
      regModal.setAttribute("aria-hidden", "true");
      activeCard = null;
      busy = false;
      showErr("");
    }

    function openModal(card) {
      activeCard = card;
      const isReg = card.dataset.reg === "1";
      const fee = Math.max(0, Number(card.dataset.fee || 0) || 0);
      const minp = Math.max(0, Number(card.dataset.minp || 0) || 0);
      const filled = Math.max(0, Number(card.dataset.filled || 0) || 0);
      const total = Math.max(1, Number(card.dataset.total || 1) || 1);
      const left = Math.max(0, total - filled);
      const note = (card.dataset.note || "").trim();

      if (mTitle) mTitle.textContent = card.dataset.eventTitle || "Upcoming Event";
      if (mDate) mDate.textContent = card.dataset.dateLabel || "";

      const rows = [];
      rows.push(
        `<div class="ev-m-row ${fee > 0 ? "warn" : "ok"}"><span>Entry Fee</span><strong>${
          fee > 0 ? `Rs. ${fee}/=` : "Free"
        }</strong></div>`
      );
      if (minp > 0) {
        const met = filled >= minp;
        rows.push(
          `<div class="ev-m-row ${met ? "ok" : ""}"><span>Minimum Players Rule</span><strong>At least ${minp} players required (${filled}/${minp} joined)</strong></div>`
        );
      } else {
        rows.push(`<div class="ev-m-row"><span>Minimum Players</span><strong>No minimum required</strong></div>`);
      }
      rows.push(`<div class="ev-m-row"><span>Available Spots</span><strong>${left} of ${total} left</strong></div>`);
      if (note) {
        rows.push(`<div class="ev-m-note">${escModal(note)}</div>`);
      }
      if (mDetails) mDetails.innerHTML = rows.join("");

      showErr("");
      if (isReg) {
        if (mAgreeWrap) mAgreeWrap.hidden = true;
        if (mConfirm) {
          mConfirm.textContent = "Withdraw registration";
          mConfirm.className = "ev-m-confirm danger";
          mConfirm.disabled = false;
        }
      } else {
        if (mAgreeWrap) mAgreeWrap.hidden = false;
        if (mAgree) mAgree.checked = false;
        if (mAgreeText) {
          if (fee > 0 && minp > 0) {
            mAgreeText.textContent = `I agree to the Rs. ${fee}/= entry fee and understand this event runs only if at least ${minp} players register.`;
          } else if (fee > 0) {
            mAgreeText.textContent = `I agree to pay the Rs. ${fee}/= entry fee and register for this event.`;
          } else if (minp > 0) {
            mAgreeText.textContent = `I understand this event requires at least ${minp} registered players to proceed.`;
          } else {
            mAgreeText.textContent = "I confirm my registration for this event.";
          }
        }
        if (mConfirm) {
          mConfirm.textContent = "Confirm registration";
          mConfirm.className = "ev-m-confirm";
          mConfirm.disabled = false;
        }
      }

      regModal.classList.add("open");
      regModal.setAttribute("aria-hidden", "false");
    }

    document.querySelectorAll("[data-ev-reg]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const card = btn.closest(".ev[data-event-id]");
        if (card) openModal(card);
      });
    });

    if (mClose) mClose.addEventListener("click", closeModal);
    if (mCancel) mCancel.addEventListener("click", closeModal);
    regModal.addEventListener("click", (e) => {
      if (e.target === regModal && !busy) closeModal();
    });

    const onKeyDown = (e) => {
      if (e.key === "Escape" && regModal.classList.contains("open") && !busy) closeModal();
    };
    document.addEventListener("keydown", onKeyDown);
    if (BH && BH.onCleanup) BH.onCleanup(() => document.removeEventListener("keydown", onKeyDown));

    if (mConfirm) {
      mConfirm.addEventListener("click", async () => {
        if (!activeCard || busy) return;
        const evId = activeCard.dataset.eventId;
        const isReg = activeCard.dataset.reg === "1";

        if (!isReg && mAgree && !mAgree.checked) {
          showErr("Please tick the confirmation box to proceed.");
          return;
        }

        busy = true;
        showErr("");
        mConfirm.disabled = true;
        mConfirm.textContent = isReg ? "Withdrawing..." : "Registering...";

        try {
          const data = await BH.apiFetch(`/api/events/${evId}/register`, {
            method: isReg ? "DELETE" : "POST",
          });
          activeCard.dataset.filled = String(data.filled_spots ?? 0);
          activeCard.dataset.total = String(data.total_spots ?? 1);
          activeCard.dataset.reg = data.is_registered ? "1" : "0";
          activeCard.dataset.registrants = JSON.stringify(data.registrants || []);
          renderEventCard(activeCard);
          closeModal();
        } catch (err) {
          busy = false;
          mConfirm.disabled = false;
          mConfirm.textContent = isReg ? "Withdraw registration" : "Confirm registration";
          showErr(err && err.message ? err.message : "Could not update registration.");
        }
      });
    }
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
