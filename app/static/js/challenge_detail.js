/**
 * BlackHatters // Dedicated Challenge Details Controller (CSP-safe, PJAX-safe)
 * - Live elapsed open-timer counting forward from 00:00:00 (stops on solve or expiry)
 * - Expiry countdown ring strip
 * - Two-step hint unlock, flag submission with shake feedback, and AI Mentor nudges
 */

(function (BH) {
  "use strict";

  const seedEl = document.getElementById("cd-seed");
  if (!seedEl) return;

  let data;
  try {
    data = JSON.parse(seedEl.textContent || "{}");
  } catch {
    return;
  }

  const pageLoadedAt = Date.now();
  const baseElapsed = data.elapsed_seconds != null ? Number(data.elapsed_seconds) : null;
  const remExpAtLoad = data.remaining_exp_sec != null ? Number(data.remaining_exp_sec) : null;
  let pendingHintId = null;

  const stopwatchEl = document.getElementById("cd-stopwatch");
  const timerBadgeEl = document.getElementById("cd-timer-badge");
  const timerCaptionEl = document.getElementById("cd-timer-caption");
  const userScoreEl = document.getElementById("cd-user-score");
  const flagCardEl = document.getElementById("cd-flag-card");
  const hintsListEl = document.getElementById("cd-hints-list");

  function fmtHMS(sec) {
    if (sec === null || sec === undefined || !Number.isFinite(sec)) return "--:--:--";
    const s = Math.max(0, Math.floor(sec));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    return [h, m, r].map((n) => String(n).padStart(2, "0")).join(":");
  }

  function isNowExpired() {
    if (data.is_expired) return true;
    if (remExpAtLoad !== null) {
      const elapsedSinceLoad = Math.floor((Date.now() - pageLoadedAt) / 1000);
      return remExpAtLoad - elapsedSinceLoad <= 0;
    }
    if (data.expires_at) {
      const expMs = new Date(data.expires_at).getTime();
      if (Number.isFinite(expMs) && expMs <= Date.now()) return true;
    }
    return false;
  }

  function renderTimer() {
    if (!stopwatchEl || !timerBadgeEl || !timerCaptionEl) return;

    if (data.is_hidden) {
      stopwatchEl.textContent = "00:00:00";
      timerBadgeEl.textContent = "PAUSED · HIDDEN";
      timerBadgeEl.className = "cd-tbadge paused-hidden";
      timerCaptionEl.textContent = "Challenge is hidden — open timer does not run until unhidden.";
      return;
    }

    if (data.solved) {
      stopwatchEl.textContent = data.elapsed_seconds != null ? fmtHMS(data.elapsed_seconds) : "--:--:--";
      timerBadgeEl.textContent = "STOPPED · SOLVED";
      timerBadgeEl.className = "cd-tbadge solved";
      timerCaptionEl.textContent =
        data.elapsed_seconds != null
          ? "Timer stopped when challenge was solved."
          : "Challenge already solved prior to live timer tracking.";
      return;
    }

    if (isNowExpired()) {
      const becameExpiredNow = !data.is_expired;
      data.is_expired = true;
      data.timer_state = "expired";
      let frozen = 0;
      if (baseElapsed !== null && remExpAtLoad !== null) {
        frozen = Math.max(0, baseElapsed + remExpAtLoad);
      } else if (baseElapsed !== null) {
        frozen = baseElapsed;
      }
      stopwatchEl.textContent = fmtHMS(frozen);
      timerBadgeEl.textContent = "STOPPED · EXPIRED";
      timerBadgeEl.className = "cd-tbadge expired";
      timerCaptionEl.textContent = "Challenge expired — timer frozen.";
      if (becameExpiredNow) {
        renderFlagCard();
        renderHints();
      }
      return;
    }

    if (!data.ctf_active) {
      stopwatchEl.textContent = fmtHMS(baseElapsed !== null ? baseElapsed : 0);
      timerBadgeEl.textContent = "PAUSED · CTF PAUSED";
      timerBadgeEl.className = "cd-tbadge paused-ctf";
      timerCaptionEl.textContent = "Competition is paused by administrators — timer paused until resumed.";
      return;
    }

    const delta = Math.max(0, Math.floor((Date.now() - pageLoadedAt) / 1000));
    const cur = (baseElapsed !== null ? baseElapsed : 0) + delta;
    stopwatchEl.textContent = fmtHMS(cur);
    timerBadgeEl.textContent = "RUNNING";
    timerBadgeEl.className = "cd-tbadge running";
    timerCaptionEl.textContent = "Counting from 00:00:00 since first open — stops on solve or expiry.";
  }

  function renderExpiryStrip() {
    const strip = document.getElementById("cd-exp-strip");
    if (!strip) return;
    const expIso = strip.getAttribute("data-exp");
    if (!expIso) return;
    const expMs = new Date(expIso).getTime();
    if (!Number.isFinite(expMs)) return;

    const D = 86400;
    const H = 3600;
    const CIRC = 125.66;
    const TL = { "": "Plenty of time", warn: "Ending soon", crit: "Last chance", gone: "Closed" };
    const CLOCK_SVG =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
    const LOCK_SVG =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';

    const createdIso = strip.getAttribute("data-created");
    const createdMs = createdIso ? new Date(createdIso).getTime() : NaN;
    const winSec =
      Number.isFinite(createdMs) && expMs > createdMs
        ? Math.max(3600, Math.floor((expMs - createdMs) / 1000))
        : 15 * D;

    const s = Math.max(0, Math.floor((expMs - Date.now()) / 1000));
    const isSolved = Boolean(data.solved);
    const isExt = strip.getAttribute("data-ext") === "1";
    let k = s <= 0 ? "gone" : s < H ? "crit" : s < D ? "warn" : "";
    if (isSolved) k = "bw";
    else if (isExt && s > 0) k = "ext";
    const gone = !isSolved && k === "gone";
    const offset = gone ? CIRC : CIRC * (1 - Math.min(1, s / winSec));

    if (!strip.dataset.init) {
      strip.dataset.init = "1";
      strip.innerHTML =
        `<div class="ring"><svg class="r" viewBox="0 0 50 50"><circle class="bg" cx="25" cy="25" r="20"/><circle class="fg" cx="25" cy="25" r="20"/></svg><div class="ic"></div></div>` +
        `<div class="tx"><small></small><div class="dg"></div></div><span class="tier"></span>`;
    }

    function digits(sec) {
      const d = Math.floor(sec / D);
      const h = Math.floor((sec % D) / H);
      const m = Math.floor((sec % H) / 60);
      const x = sec % 60;
      const pad = (n) => String(n).padStart(2, "0");
      const parts =
        d > 0
          ? [[d, "d"], [pad(h), "h"], [pad(m), "m"]]
          : h > 0
          ? [[pad(h), "h"], [pad(m), "m"], [pad(x), "s"]]
          : [[pad(m), "m"], [pad(x), "s"]];
      return parts.map(([v, u]) => `<span>${v}<em>${u}</em></span>`).join("");
    }

    const tierLabels = { ...TL, ext: "Extended 5d+", bw: "Solved" };
    strip.className = "ex" + (k ? " " + k : "");
    strip.querySelector(".ic").innerHTML = gone ? LOCK_SVG : CLOCK_SVG;
    strip.querySelector(".tx small").textContent = gone
      ? "Submissions closed"
      : isSolved
      ? "Completed"
      : isExt
      ? "Extended time"
      : "Expires in";
    strip.querySelector(".dg").innerHTML = gone ? "<span>Expired</span>" : digits(s);
    strip.querySelector(".tier").textContent = tierLabels[k] || "";
    strip.querySelector(".fg").style.strokeDashoffset = String(offset);
  }

  function renderPointsAndMeta() {
    if (userScoreEl) userScoreEl.textContent = String(data.user_score);
    const ptsBadge = document.getElementById("cd-pts-badge");
    const solvesBadge = document.getElementById("cd-solves-badge");
    const worthVal = document.getElementById("cd-worth-val");
    const hintsSpent = document.getElementById("cd-hints-spent");
    const aiRow = document.getElementById("cd-ai-spent-row");
    const aiSpent = document.getElementById("cd-ai-spent");
    const netVal = document.getElementById("cd-net-val");
    const startedLbl = document.getElementById("cd-started-label");
    const fastestLbl = document.getElementById("cd-fastest-label");

    if (ptsBadge) ptsBadge.textContent = `${data.points} pts`;
    if (solvesBadge) solvesBadge.textContent = `${data.solves_count} solve${data.solves_count === 1 ? "" : "s"}`;
    const baseWorth = data.solved && data.awarded_points != null ? data.awarded_points : data.points;
    if (worthVal) worthVal.textContent = `${baseWorth} pts`;
    if (hintsSpent) hintsSpent.textContent = data.hints_spent > 0 ? `−${data.hints_spent} pts` : "0";
    if (aiRow && aiSpent) {
      aiRow.classList.toggle("hidden", !(data.ai_spent > 0));
      aiSpent.textContent = `−${data.ai_spent || 0} pts`;
    }
    if (netVal) netVal.textContent = `${data.net_points} pts`;
    if (startedLbl && data.started_at_label) startedLbl.textContent = data.started_at_label;
    if (fastestLbl) {
      fastestLbl.textContent = data.fastest_solve
        ? `${data.fastest_solve.username} · ${data.fastest_solve.elapsed_hms}`
        : "No timed solve yet";
    }
  }

  function renderFlagCard() {
    if (!flagCardEl) return;
    if (data.solved) {
      const pts = data.awarded_points != null ? data.awarded_points : data.points;
      const solveTimeStr = data.elapsed_seconds != null ? fmtHMS(data.elapsed_seconds) : "Recorded";
      flagCardEl.innerHTML =
        `<div class="cd-card won">` +
        `<h3>Solved</h3>` +
        `<div class="cd-row"><span>Points earned</span><b>+${pts} pts</b></div>` +
        `<div class="cd-row"><span>Solve time</span><b>${solveTimeStr}</b></div>` +
        `<div class="cd-small">Nice work. This challenge is recorded on the live scoreboard.</div>` +
        `</div>`;
      return;
    }

    const disabled = Boolean(data.is_expired || !data.ctf_active);
    const statusText = data.is_expired
      ? "This challenge has expired. Submissions are closed."
      : !data.ctf_active
      ? String(data.ctf_inactive_reason || "Submissions are paused right now.")
      : "";
    const statusClass = data.is_expired ? "err" : !data.ctf_active ? "warn" : "";

    flagCardEl.innerHTML =
      `<div class="cd-card">` +
      `<h3>Submit flag</h3>` +
      `<form id="cd-flag-form" autocomplete="off">` +
      `<input class="cd-fi" id="cd-flag-input" maxlength="255" placeholder="Enter flag..." spellcheck="false" aria-label="Flag"${disabled ? " disabled" : ""}>` +
      `<button class="btn btn-primary cd-submit-btn" type="submit" id="cd-submit-btn"${disabled ? " disabled" : ""}>Submit Flag</button>` +
      `</form>` +
      `<div class="msg ${statusClass}" id="cd-flag-msg"></div>` +
      `<div class="cd-small">Limit: brute-force attempts are automatically rate-limited &amp; logged.</div>` +
      `</div>`;

    const msgEl = document.getElementById("cd-flag-msg");
    if (msgEl && statusText) msgEl.textContent = statusText;

    const form = document.getElementById("cd-flag-form");
    if (form && !disabled) {
      form.addEventListener("submit", handleFlagSubmit);
    }
  }

  function renderHints() {
    if (!hintsListEl || !Array.isArray(data.hints)) return;
    hintsListEl.innerHTML = "";
    const locked = Boolean(data.solved || isNowExpired());

    data.hints.forEach((h, idx) => {
      const box = document.createElement("div");
      box.className = "cd-hint" + (h.unlocked ? " open" : "");

      const head = document.createElement("div");
      head.className = "cd-hr";

      const title = document.createElement("b");
      title.textContent = `Hint ${idx + 1}`;
      const cost = document.createElement("span");
      cost.className = "cd-hcost";
      cost.textContent = h.cost > 0 ? `−${h.cost} pts` : "Free";

      const acts = document.createElement("div");
      acts.className = "cd-hacts";

      if (h.unlocked) {
        const lbl = document.createElement("span");
        lbl.style.color = "var(--green)";
        lbl.textContent = "Unlocked";
        acts.appendChild(lbl);
      } else if (pendingHintId === h.id) {
        const ask = document.createElement("span");
        ask.textContent = h.cost > 0 ? `Spend ${h.cost} pts?` : "Unlock free?";
        const confirmBtn = document.createElement("button");
        confirmBtn.type = "button";
        confirmBtn.className = "btn btn-primary btn-sm";
        confirmBtn.textContent = "Unlock";
        confirmBtn.disabled = locked;
        confirmBtn.addEventListener("click", () => unlockHint(h.id));

        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "btn btn-secondary btn-sm";
        cancelBtn.textContent = "Cancel";
        cancelBtn.addEventListener("click", () => {
          pendingHintId = null;
          renderHints();
        });
        acts.append(ask, confirmBtn, cancelBtn);
      } else {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "btn btn-secondary btn-sm";
        btn.textContent = h.cost > 0 ? `Unlock (−${h.cost} pts)` : "Unlock Free";
        btn.disabled = locked;
        btn.addEventListener("click", () => {
          pendingHintId = h.id;
          renderHints();
        });
        acts.appendChild(btn);
      }

      head.append(title, cost, acts);
      box.appendChild(head);

      if (h.unlocked) {
        const p = document.createElement("p");
        p.textContent = h.content || "";
        box.appendChild(p);
      }

      hintsListEl.appendChild(box);
    });
  }

  function renderAiAssistant() {
    const card = document.getElementById("cd-ai-card");
    const meta = document.getElementById("cd-ai-meta");
    const hist = document.getElementById("cd-ai-history");
    if (!card || !data.ai_assistant || !data.ai_assistant.enabled) {
      if (card) card.classList.add("hidden");
      return;
    }
    card.classList.remove("hidden");
    if (meta) {
      meta.textContent = `Cost: ${data.ai_assistant.cost} pts/request · Used ${data.ai_assistant.used}/${data.ai_assistant.limit}`;
    }
    if (hist) {
      hist.innerHTML = "";
      (data.ai_assistant.history || []).forEach((item) => {
        const uDiv = document.createElement("div");
        uDiv.className = "ai-msg user";
        uDiv.textContent = `You: ${item.question}`;
        const aDiv = document.createElement("div");
        aDiv.className = "ai-msg assistant";
        aDiv.textContent = `Mentor AI: ${item.answer}`;
        hist.append(uDiv, aDiv);
      });
    }
  }

  async function refreshFromServer() {
    const fresh = await BH.apiFetch(`/api/challenges/${data.id}`, { method: "GET" });
    data = fresh;
    renderPointsAndMeta();
    renderHints();
    renderAiAssistant();
    renderFlagCard();
    renderTimer();
    renderExpiryStrip();
  }

  async function unlockHint(hintId) {
    try {
      await BH.apiFetch(`/api/hints/${hintId}/unlock`, { method: "POST" });
      pendingHintId = null;
      await refreshFromServer();
    } catch (err) {
      pendingHintId = null;
      renderHints();
      const msgEl = document.getElementById("cd-flag-msg");
      if (msgEl) {
        msgEl.textContent = err.message || "Failed to unlock hint.";
        msgEl.className = "msg err";
      }
    }
  }

  async function handleFlagSubmit(e) {
    e.preventDefault();
    const flagInput = document.getElementById("cd-flag-input");
    const msgEl = document.getElementById("cd-flag-msg");
    const btn = document.getElementById("cd-submit-btn");
    const val = flagInput ? flagInput.value.trim() : "";
    if (!val) return;

    if (btn) btn.disabled = true;
    if (msgEl) {
      msgEl.textContent = "Checking flag on server...";
      msgEl.className = "msg";
    }

    try {
      const res = await BH.apiFetch(`/api/challenges/${data.id}/submit`, {
        method: "POST",
        body: JSON.stringify({ flag: val }),
      });

      if (userScoreEl) userScoreEl.textContent = String(res.user_score);

      if (res.correct) {
        if (msgEl) {
          msgEl.textContent = res.message;
          msgEl.className = "msg ok";
        }
        await refreshFromServer();
      } else {
        if (msgEl) {
          msgEl.textContent = res.message;
          msgEl.className = "msg err";
        }
        const form = document.getElementById("cd-flag-form");
        if (form) {
          form.classList.remove("cd-shake");
          void form.offsetWidth;
          form.classList.add("cd-shake");
        }
      }
    } catch (err) {
      if (msgEl) {
        msgEl.textContent = err.message || "Submission failed.";
        msgEl.className = "msg err";
      }
    } finally {
      const currentBtn = document.getElementById("cd-submit-btn");
      if (currentBtn) currentBtn.disabled = false;
    }
  }

  const aiForm = document.getElementById("cd-ai-form");
  if (aiForm) {
    aiForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const qInput = document.getElementById("cd-ai-input");
      const aiMsg = document.getElementById("cd-ai-msg");
      const btn = document.getElementById("cd-ai-btn");
      const q = qInput ? qInput.value.trim() : "";
      if (!q) return;

      if (btn) btn.disabled = true;
      if (aiMsg) {
        aiMsg.textContent = "Consulting AI Mentor...";
        aiMsg.className = "msg";
      }

      try {
        await BH.apiFetch(`/api/challenges/${data.id}/ai-hint`, {
          method: "POST",
          body: JSON.stringify({ question: q }),
        });
        if (qInput) qInput.value = "";
        if (aiMsg) aiMsg.textContent = "";
        await refreshFromServer();
      } catch (err) {
        if (aiMsg) {
          aiMsg.textContent = err.message || "AI hint unavailable.";
          aiMsg.className = "msg err";
        }
      } finally {
        if (btn) btn.disabled = false;
      }
    });
  }

  renderPointsAndMeta();
  renderHints();
  renderAiAssistant();
  renderFlagCard();
  renderTimer();
  renderExpiryStrip();

  const tickId = setInterval(() => {
    renderTimer();
    renderExpiryStrip();
  }, 1000);
  if (BH && BH.onCleanup) BH.onCleanup(() => clearInterval(tickId));
})(window.BH);
