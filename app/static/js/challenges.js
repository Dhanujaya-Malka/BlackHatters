/**
 * BlackHatters // Challenge Arena Interactive Controller
 * XSS-safe DOM updates, atomic hints, flag submission, and AI Hint Assistant.
 */

(function (BH) {
  "use strict";

  const modal = document.getElementById("chal-modal");
  if (!modal) return;

  let activeChallengeId = null;
  const userScoreEl = document.getElementById("user-score");
  const solvedCountEl = document.getElementById("solved-count");

  function formatExpiryText(iso) {
    if (!iso) return { text: "", expired: false, urgent: false };
    const diff = new Date(iso).getTime() - Date.now();
    if (!Number.isFinite(diff)) return { text: "", expired: false, urgent: false };
    if (diff <= 0) return { text: "EXPIRED", expired: true, urgent: false };
    const totalSec = Math.floor(diff / 1000);
    const d = Math.floor(totalSec / 86400);
    const h = Math.floor((totalSec % 86400) / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    const parts = [];
    if (d > 0) parts.push(`${d}d`);
    if (h > 0 || d > 0) parts.push(`${h}h`);
    parts.push(`${m}m`);
    if (d === 0) parts.push(`${s}s`);
    return {
      text: `EXPIRES IN ${parts.join(" ")}`,
      expired: false,
      urgent: d === 0 && h < 12,
    };
  }

  function tickExpiries() {
    const D = 86400;
    const H = 3600;
    const CIRC = 125.66;
    const TL = { "": "Plenty of time", warn: "Ending soon", crit: "Last chance", gone: "Closed" };
    const CLOCK_SVG =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
    const LOCK_SVG =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';

    function buildDigitsHtml(s) {
      const d = Math.floor(s / D);
      const h = Math.floor((s % D) / H);
      const m = Math.floor((s % H) / 60);
      const x = s % 60;
      const pad = (n) => String(n).padStart(2, "0");
      const parts =
        d > 0
          ? [[d, "d"], [pad(h), "h"], [pad(m), "m"]]
          : h > 0
          ? [[pad(h), "h"], [pad(m), "m"], [pad(x), "s"]]
          : [[pad(m), "m"], [pad(x), "s"]];
      return parts.map(([v, u]) => `<span>${v}<em>${u}</em></span>`).join("");
    }

    document.querySelectorAll(".chal[data-exp]").forEach((card) => {
      const expIso = card.getAttribute("data-exp");
      const strip = card.querySelector("[data-ex-strip]");
      if (!expIso || !strip) return;
      const expMs = new Date(expIso).getTime();
      if (!Number.isFinite(expMs)) return;

      const createdIso = card.getAttribute("data-created");
      const createdMs = createdIso ? new Date(createdIso).getTime() : NaN;
      const winSec =
        Number.isFinite(createdMs) && expMs > createdMs
          ? Math.max(3600, Math.floor((expMs - createdMs) / 1000))
          : 15 * D;

      const s = Math.max(0, Math.floor((expMs - Date.now()) / 1000));
      const isSolved = card.classList.contains("done");
      const isExt = card.getAttribute("data-ext") === "1";
      let k = s <= 0 ? "gone" : s < H ? "crit" : s < D ? "warn" : "";
      if (isSolved) k = "bw";
      else if (isExt && s > 0) k = "ext";
      const gone = !isSolved && k === "gone";
      const offset = gone ? CIRC : CIRC * (1 - Math.min(1, s / winSec));

      card.classList.remove("warn", "crit", "exp", "ext");
      if (k === "warn" || k === "crit" || k === "ext") card.classList.add(k);
      if (gone) card.classList.add("exp");

      if (!strip.dataset.init) {
        strip.dataset.init = "1";
        strip.innerHTML =
          `<div class="ring"><svg class="r" viewBox="0 0 50 50"><circle class="bg" cx="25" cy="25" r="20"/><circle class="fg" cx="25" cy="25" r="20"/></svg><div class="ic"></div></div>` +
          `<div class="tx"><small></small><div class="dg"></div></div><span class="tier"></span>`;
      }
      const tierLabels = {
        ...TL,
        ext: "Extended 5d+",
        bw: "Solved",
      };
      strip.className = "ex" + (k ? " " + k : "");
      strip.querySelector(".ic").innerHTML = gone ? LOCK_SVG : CLOCK_SVG;
      strip.querySelector(".tx small").textContent = gone
        ? "Submissions closed"
        : isSolved
        ? "Completed"
        : isExt
        ? "Extended time"
        : "Expires in";
      strip.querySelector(".dg").innerHTML = gone ? "<span>Expired</span>" : buildDigitsHtml(s);
      strip.querySelector(".tier").textContent = tierLabels[k] || "";
      strip.querySelector(".fg").style.strokeDashoffset = String(offset);
    });

    document.querySelectorAll(".chal-exp[data-exp]").forEach((el) => {
      const info = formatExpiryText(el.getAttribute("data-exp"));
      el.textContent = info.text;
      el.classList.toggle("expired", info.expired);
      el.classList.toggle("urgent", info.urgent);
    });
  }
  tickExpiries();
  setInterval(tickExpiries, 1000);

  /* Primary Tabs (ALL / SOLVED / EXPIRED) & Category Filter Pills */
  const mainFilterBar = document.getElementById("main-filter-bar");
  const catFilterBar = document.getElementById("cat-filter-bar");

  function applyChallengeFilter() {
    const activeMain = mainFilterBar
      ? mainFilterBar.querySelector(".filter-pill.active")?.getAttribute("data-main-filter") || "ALL"
      : "ALL";
    const isAllTab = activeMain === "ALL";
    if (catFilterBar) {
      catFilterBar.classList.toggle("hidden", !isAllTab);
    }

    const activeCat = catFilterBar
      ? catFilterBar.querySelector(".filter-pill.active")?.getAttribute("data-filter") || "ALL"
      : "ALL";

    document.querySelectorAll(".category-block").forEach((blk) => {
      const cat = blk.getAttribute("data-cat") || "";
      if (!isAllTab) {
        blk.classList.toggle("hidden", cat !== activeMain);
      } else if (activeCat === "ALL") {
        blk.classList.toggle("hidden", cat === "__SOLVED__" || cat === "__EXPIRED__");
      } else {
        blk.classList.toggle("hidden", cat !== activeCat);
      }
    });
  }

  if (mainFilterBar) {
    mainFilterBar.querySelectorAll(".filter-pill").forEach((pill) => {
      pill.addEventListener("click", () => {
        mainFilterBar.querySelectorAll(".filter-pill").forEach((p) => p.classList.remove("active"));
        pill.classList.add("active");
        applyChallengeFilter();
      });
    });
  }

  if (catFilterBar) {
    catFilterBar.querySelectorAll(".filter-pill").forEach((pill) => {
      pill.addEventListener("click", () => {
        catFilterBar.querySelectorAll(".filter-pill").forEach((p) => p.classList.remove("active"));
        pill.classList.add("active");
        applyChallengeFilter();
      });
    });
  }

  /* Open Challenge Modal */
  async function openChallenge(chalId) {
    const cardEl = document.querySelector(`.chal[data-id="${chalId}"]`);
    if (cardEl && cardEl.classList.contains("locked-kali")) {
      alert("Challenges are locked. Please log in from a Kali Linux browser to open challenges.");
      return;
    }
    activeChallengeId = chalId;
    const msgEl = document.getElementById("m-msg");
    const flagInput = document.getElementById("m-flag");
    if (msgEl) {
      msgEl.textContent = "";
      msgEl.className = "msg";
    }
    if (flagInput) flagInput.value = "";

    try {
      const data = await BH.apiFetch(`/api/challenges/${chalId}`, { method: "GET" });
      renderModal(data);
      modal.classList.add("open");
      if (flagInput && !data.solved) flagInput.focus();
    } catch (err) {
      alert(err.message || "Failed to load challenge.");
    }
  }

  function renderModal(data) {
    document.getElementById("m-cat").textContent = `// ${data.category.toUpperCase()} // ${data.points} PTS // ${data.solves_count} SOLVES`;
    document.getElementById("m-title").textContent = data.title;
    document.getElementById("m-desc").textContent = data.description;

    const dynInfo = document.getElementById("m-dynamic");
    if (dynInfo) {
      dynInfo.textContent = data.is_dynamic
        ? `Dynamic Scoring: starts at ${data.initial_points} pts, decays down to ${data.min_points} pts.`
        : "Static Scoring";
    }

    const expEl = document.getElementById("m-exp");
    if (expEl) {
      if (data.expires_at) {
        expEl.setAttribute("data-exp", data.expires_at);
        const info = formatExpiryText(data.expires_at);
        expEl.textContent = info.text;
        expEl.classList.remove("hidden");
        expEl.classList.toggle("expired", info.expired);
        expEl.classList.toggle("urgent", info.urgent);
      } else {
        expEl.removeAttribute("data-exp");
        expEl.classList.add("hidden");
      }
    }

    if (userScoreEl) userScoreEl.textContent = String(data.user_score);

    // Flag form visibility
    const submitRow = document.getElementById("m-flag-wrap");
    const solvedBanner = document.getElementById("m-solved-banner");
    if (submitRow && solvedBanner) {
      submitRow.classList.toggle("hidden", data.solved);
      solvedBanner.classList.toggle("hidden", !data.solved);
    }

    // Files
    const filesSection = document.getElementById("m-files-section");
    const filesList = document.getElementById("m-files-list");
    filesList.innerHTML = "";
    if (data.files && data.files.length > 0) {
      filesSection.classList.remove("hidden");
      data.files.forEach((f) => {
        const a = document.createElement("a");
        a.className = "file-chip";
        a.href = f.url;
        const sizeKb = Math.max(1, Math.round(f.size / 1024));
        a.textContent = `↓ ${f.name} (${sizeKb} KB)`;
        filesList.appendChild(a);
      });
    } else {
      filesSection.classList.add("hidden");
    }

    // Hints
    const hintsSection = document.getElementById("m-hints-section");
    const hintsList = document.getElementById("m-hints-list");
    hintsList.innerHTML = "";
    if (data.hints && data.hints.length > 0) {
      hintsSection.classList.remove("hidden");
      data.hints.forEach((h, idx) => {
        const card = document.createElement("div");
        card.className = "hint-card";
        if (h.unlocked) {
          const lbl = document.createElement("div");
          lbl.style.color = "var(--green)";
          lbl.style.fontFamily = "var(--font-mono)";
          lbl.style.fontSize = "0.74rem";
          lbl.style.marginBottom = "4px";
          lbl.textContent = `HINT #${idx + 1} // UNLOCKED`;
          const body = document.createElement("div");
          body.style.color = "#e4e4e7";
          body.textContent = h.content || "";
          card.appendChild(lbl);
          card.appendChild(body);
        } else {
          const row = document.createElement("div");
          row.style.display = "flex";
          row.style.justifyContent = "space-between";
          row.style.alignItems = "center";
          row.style.gap = "12px";

          const txt = document.createElement("span");
          txt.style.fontFamily = "var(--font-mono)";
          txt.style.fontSize = "0.82rem";
          txt.style.color = "var(--muted)";
          txt.textContent = `Hint #${idx + 1} — Cost: ${h.cost} pts`;

          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "btn btn-secondary btn-sm";
          btn.textContent = h.cost > 0 ? `Unlock (-${h.cost} pts)` : "Unlock Free";
          btn.addEventListener("click", () => unlockHint(h.id));
          row.appendChild(txt);
          row.appendChild(btn);
          card.appendChild(row);
        }
        hintsList.appendChild(card);
      });
    } else {
      hintsSection.classList.add("hidden");
    }

    // AI Hint Assistant
    const aiSection = document.getElementById("m-ai-section");
    const aiHistory = document.getElementById("m-ai-history");
    const aiMeta = document.getElementById("m-ai-meta");
    const aiMsg = document.getElementById("m-ai-msg");
    if (aiMsg) {
      aiMsg.textContent = "";
      aiMsg.className = "msg";
    }
    if (data.ai_assistant && data.ai_assistant.enabled) {
      aiSection.classList.remove("hidden");
      aiMeta.textContent = `Cost: ${data.ai_assistant.cost} pts/request // Used: ${data.ai_assistant.used}/${data.ai_assistant.limit}`;
      aiHistory.innerHTML = "";
      data.ai_assistant.history.forEach((item) => {
        const uDiv = document.createElement("div");
        uDiv.className = "ai-msg user";
        uDiv.textContent = `You: ${item.question}`;
        const aDiv = document.createElement("div");
        aDiv.className = "ai-msg assistant";
        aDiv.textContent = `Mentor AI: ${item.answer}`;
        aiHistory.appendChild(uDiv);
        aiHistory.appendChild(aDiv);
      });
    } else {
      aiSection.classList.add("hidden");
    }
  }

  async function unlockHint(hintId) {
    const msgEl = document.getElementById("m-msg");
    try {
      await BH.apiFetch(`/api/hints/${hintId}/unlock`, { method: "POST" });
      const fresh = await BH.apiFetch(`/api/challenges/${activeChallengeId}`, { method: "GET" });
      renderModal(fresh);
    } catch (err) {
      msgEl.textContent = err.message;
      msgEl.className = "msg err";
    }
  }

  /* Card click listeners */
  document.querySelectorAll(".chal[data-id]").forEach((card) => {
    card.addEventListener("click", () => {
      const id = card.getAttribute("data-id");
      if (id) openChallenge(id);
    });
  });

  /* Flag Submission */
  const flagForm = document.getElementById("m-flag-form");
  if (flagForm) {
    flagForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!activeChallengeId) return;
      const flagInput = document.getElementById("m-flag");
      const msgEl = document.getElementById("m-msg");
      const submitBtn = document.getElementById("m-submit-btn");

      const val = (flagInput.value || "").trim();
      if (!val) return;

      submitBtn.disabled = true;
      msgEl.textContent = "Checking flag on server...";
      msgEl.className = "msg";

      try {
        const res = await BH.apiFetch(`/api/challenges/${activeChallengeId}/submit`, {
          method: "POST",
          body: JSON.stringify({ flag: val }),
        });

        if (userScoreEl) userScoreEl.textContent = String(res.user_score);

        if (res.correct) {
          msgEl.textContent = res.message;
          msgEl.className = "msg ok";
          const card = document.querySelector(`.chal[data-id="${activeChallengeId}"]`);
          if (card) {
            if (!card.classList.contains("done") && solvedCountEl) {
              solvedCountEl.textContent = String(Number(solvedCountEl.textContent || 0) + 1);
            }
            card.classList.add("done");
            const ptEl = card.querySelector(".pt");
            if (ptEl) ptEl.textContent = `${res.challenge_points} PTS`;
          }
          setTimeout(async () => {
            const fresh = await BH.apiFetch(`/api/challenges/${activeChallengeId}`, { method: "GET" });
            renderModal(fresh);
          }, 600);
        } else {
          msgEl.textContent = res.message;
          msgEl.className = "msg err";
        }
      } catch (err) {
        msgEl.textContent = err.message || "Submission failed.";
        msgEl.className = "msg err";
      } finally {
        submitBtn.disabled = false;
      }
    });
  }

  /* AI Hint Request */
  const aiForm = document.getElementById("m-ai-form");
  if (aiForm) {
    aiForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!activeChallengeId) return;
      const qInput = document.getElementById("m-ai-input");
      const aiMsg = document.getElementById("m-ai-msg");
      const btn = document.getElementById("m-ai-btn");
      const q = (qInput.value || "").trim();
      if (!q) return;

      btn.disabled = true;
      aiMsg.textContent = "Consulting AI Mentor...";
      aiMsg.className = "msg";

      try {
        await BH.apiFetch(`/api/challenges/${activeChallengeId}/ai-hint`, {
          method: "POST",
          body: JSON.stringify({ question: q }),
        });
        qInput.value = "";
        aiMsg.textContent = "";
        const fresh = await BH.apiFetch(`/api/challenges/${activeChallengeId}`, { method: "GET" });
        renderModal(fresh);
      } catch (err) {
        aiMsg.textContent = err.message || "AI hint unavailable.";
        aiMsg.className = "msg err";
      } finally {
        btn.disabled = false;
      }
    });
  }

  /* Close Modal */
  const closeBtn = document.getElementById("m-close");
  if (closeBtn) {
    closeBtn.addEventListener("click", () => modal.classList.remove("open"));
  }
  const closeAltBtn = document.getElementById("m-close-alt");
  if (closeAltBtn) {
    closeAltBtn.addEventListener("click", () => modal.classList.remove("open"));
  }
  modal.addEventListener("click", (e) => {
    if (e.target === modal) modal.classList.remove("open");
  });
  const sig = BH.getPageSignal ? BH.getPageSignal() : undefined;
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") modal.classList.remove("open");
  }, { signal: sig });
})(window.BH);
