/**
 * BlackHatters // Admin Command Center Controller
 */

(function (BH) {
  "use strict";

  const root = document.getElementById("admin-root");
  if (!root) return;

  function activateTab(target) {
    if (!target) return;
    document.querySelectorAll(".admin-tab-btn").forEach((b) => {
      b.classList.toggle("active", b.getAttribute("data-tab") === target);
    });
    document.querySelectorAll(".admin-tab-panel").forEach((p) => {
      p.classList.toggle("active", p.id === `tab-${target}`);
    });
  }

  function reloadSoft() {
    const activeBtn = document.querySelector(".admin-tab-btn.active");
    const activeTab = activeBtn ? activeBtn.getAttribute("data-tab") : "challenges";
    try {
      sessionStorage.setItem("bh_admin_tab", activeTab || "challenges");
      sessionStorage.setItem("bh_admin_scroll", String(window.scrollY || 0));
    } catch {
      // Ignore storage errors
    }
    if (BH.navigate) BH.navigate(window.location.pathname, false);
    else window.location.reload();
  }

  // Restore saved tab, scroll position, and status message after soft reload
  try {
    const savedTab = sessionStorage.getItem("bh_admin_tab");
    if (savedTab) activateTab(savedTab);
    const savedScroll = sessionStorage.getItem("bh_admin_scroll");
    if (savedScroll !== null) {
      sessionStorage.removeItem("bh_admin_scroll");
      const y = Number(savedScroll);
      requestAnimationFrame(() => {
        window.scrollTo({ top: Number.isFinite(y) ? y : 0, behavior: "instant" });
      });
    }
    const savedChalMsg = sessionStorage.getItem("bh_admin_chal_msg");
    if (savedChalMsg) {
      sessionStorage.removeItem("bh_admin_chal_msg");
      const cm = document.getElementById("chal-msg");
      if (cm) {
        cm.textContent = savedChalMsg;
        cm.className = "msg ok";
      }
    }
  } catch {
    // Ignore storage errors
  }

  /* 1. Admin Tab Switching */
  document.querySelectorAll(".admin-tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.getAttribute("data-tab");
      activateTab(target);
      try {
        sessionStorage.setItem("bh_admin_tab", target || "challenges");
      } catch {
        // Ignore storage errors
      }
    });
  });

  /* 2. Dynamic Scoring Fields Toggle */
  const dynCheck = document.getElementById("c-is-dynamic");
  const dynBox = document.getElementById("dynamic-fields");
  const staticPtsWrap = document.getElementById("static-pts-wrap");
  function syncDynFields() {
    if (!dynCheck || !dynBox || !staticPtsWrap) return;
    dynBox.classList.toggle("hidden", !dynCheck.checked);
    staticPtsWrap.classList.toggle("hidden", dynCheck.checked);
  }
  if (dynCheck) {
    dynCheck.addEventListener("change", syncDynFields);
    syncDynFields();
  }

  /* 3. Challenge Form Create / Edit + Inline Hints */
  const chalForm = document.getElementById("chal-form");
  const chalMsg = document.getElementById("chal-msg");
  const resetEditBtn = document.getElementById("c-reset-btn");
  const hintsListBox = document.getElementById("c-hints-list");
  const addHintRowBtn = document.getElementById("c-add-hint-btn");

  function addInlineHintRow(content = "", cost = 10) {
    if (!hintsListBox) return;
    const row = document.createElement("div");
    row.className = "inline-hint-row";
    row.style.cssText = "display:grid; grid-template-columns:1fr 90px auto; gap:8px; align-items:center;";

    const txt = document.createElement("input");
    txt.type = "text";
    txt.className = "cyber-input c-inline-hint-text";
    txt.placeholder = "Hint content...";
    txt.maxLength = 2000;
    txt.value = content;

    const cst = document.createElement("input");
    cst.type = "number";
    cst.className = "cyber-input c-inline-hint-cost";
    cst.min = "0";
    cst.max = "10000";
    cst.value = String(cost);
    cst.title = "Point Cost";

    const rm = document.createElement("button");
    rm.type = "button";
    rm.className = "btn btn-danger btn-sm";
    rm.textContent = "×";
    rm.addEventListener("click", () => row.remove());

    row.appendChild(txt);
    row.appendChild(cst);
    row.appendChild(rm);
    hintsListBox.appendChild(row);
  }

  if (addHintRowBtn) {
    addHintRowBtn.addEventListener("click", () => addInlineHintRow("", 10));
  }

  const expInput = document.getElementById("c-expires-at");
  const exp15dBtn = document.getElementById("c-exp-15d");
  const expClearBtn = document.getElementById("c-exp-clear");

  function toLocalInputVal(dateObj) {
    const pad = (n) => String(n).padStart(2, "0");
    return `${dateObj.getFullYear()}-${pad(dateObj.getMonth() + 1)}-${pad(dateObj.getDate())}T${pad(dateObj.getHours())}:${pad(dateObj.getMinutes())}`;
  }

  if (exp15dBtn && expInput) {
    exp15dBtn.addEventListener("click", () => {
      const d = new Date(Date.now() + 15 * 24 * 60 * 60 * 1000);
      expInput.value = toLocalInputVal(d);
    });
  }
  if (expClearBtn && expInput) {
    expClearBtn.addEventListener("click", () => {
      expInput.value = "";
    });
  }

  function resetChallengeForm() {
    if (!chalForm) return;
    chalForm.reset();
    document.getElementById("c-id").value = "";
    document.getElementById("c-submit-btn").textContent = "Create Challenge";
    if (resetEditBtn) resetEditBtn.classList.add("hidden");
    if (hintsListBox) hintsListBox.innerHTML = "";
    syncDynFields();
  }
  if (resetEditBtn) resetEditBtn.addEventListener("click", resetChallengeForm);

  if (chalForm) {
    chalForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const editId = document.getElementById("c-id").value;
      const inlineHints = [];
      if (hintsListBox) {
        hintsListBox.querySelectorAll(".inline-hint-row").forEach((row) => {
          const content = (row.querySelector(".c-inline-hint-text")?.value || "").trim();
          const cost = Number(row.querySelector(".c-inline-hint-cost")?.value || 10);
          if (content) inlineHints.push({ content, cost: Math.max(0, cost) });
        });
      }
      const payload = {
        title: document.getElementById("c-title").value,
        category: document.getElementById("c-category").value,
        description: document.getElementById("c-desc").value,
        points: Number(document.getElementById("c-points").value || 100),
        is_dynamic: document.getElementById("c-is-dynamic").checked,
        initial_points: Number(document.getElementById("c-init-pts").value || 500),
        min_points: Number(document.getElementById("c-min-pts").value || 100),
        decay: Number(document.getElementById("c-decay").value || 10),
        flag: document.getElementById("c-flag").value,
        flag_type: document.getElementById("c-flag-type").value,
        is_hidden: document.getElementById("c-hidden").checked,
        ai_hint_enabled: document.getElementById("c-ai").checked,
        expires_at: expInput && expInput.value ? new Date(expInput.value).toISOString() : "",
        hints: inlineHints.length ? inlineHints : null,
      };

      try {
        if (editId) {
          await BH.apiFetch(`/api/admin/challenges/${editId}`, {
            method: "PUT",
            body: JSON.stringify(payload),
          });
        } else {
          await BH.apiFetch("/api/admin/challenges", {
            method: "POST",
            body: JSON.stringify(payload),
          });
        }
        try {
          sessionStorage.setItem(
            "bh_admin_chal_msg",
            editId ? "Challenge updated." : "Challenge created."
          );
        } catch {
          // Ignore storage errors
        }
        reloadSoft();
      } catch (err) {
        chalMsg.textContent = err.message;
        chalMsg.className = "msg err";
      }
    });
  }

  /* Populate Edit Form */
  document.querySelectorAll("[data-edit-chal]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-edit-chal");
      try {
        const ch = await BH.apiFetch(`/api/admin/challenges/${id}`, { method: "GET" });
        document.getElementById("c-id").value = ch.id;
        document.getElementById("c-title").value = ch.title;
        document.getElementById("c-category").value = ch.category;
        document.getElementById("c-desc").value = ch.description;
        document.getElementById("c-points").value = ch.points;
        document.getElementById("c-is-dynamic").checked = ch.is_dynamic;
        document.getElementById("c-init-pts").value = ch.initial_points;
        document.getElementById("c-min-pts").value = ch.min_points;
        document.getElementById("c-decay").value = ch.decay;
        document.getElementById("c-flag").value = ch.flag;
        document.getElementById("c-flag-type").value = ch.flag_type;
        document.getElementById("c-hidden").checked = ch.is_hidden;
        document.getElementById("c-ai").checked = ch.ai_hint_enabled;
        if (expInput) {
          expInput.value = ch.expires_at ? toLocalInputVal(new Date(ch.expires_at)) : "";
        }
        document.getElementById("c-submit-btn").textContent = "Update Challenge";
        if (resetEditBtn) resetEditBtn.classList.remove("hidden");
        syncDynFields();
        chalForm.scrollIntoView({ behavior: "smooth" });
      } catch (err) {
        alert(err.message);
      }
    });
  });

  /* Toggle Hide Challenge */
  document.querySelectorAll("[data-toggle-hide]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-toggle-hide");
      try {
        await BH.apiFetch(`/api/admin/challenges/${id}/toggle-hide`, { method: "POST" });
        reloadSoft();
      } catch (err) {
        alert(err.message);
      }
    });
  });

  /* Delete Challenge */
  document.querySelectorAll("[data-del-chal]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-del-chal");
      if (!confirm("Delete this challenge and all its files/solves permanently?")) return;
      try {
        await BH.apiFetch(`/api/admin/challenges/${id}`, { method: "DELETE" });
        reloadSoft();
      } catch (err) {
        alert(err.message);
      }
    });
  });

  /* Upload Challenge File */
  const uploadForm = document.getElementById("upload-form");
  const uploadMsg = document.getElementById("upload-msg");
  if (uploadForm) {
    uploadForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const chalId = document.getElementById("u-chal-id").value;
      const fileInp = document.getElementById("u-file");
      if (!chalId || !fileInp.files[0]) return;
      const fd = new FormData();
      fd.append("file", fileInp.files[0]);
      try {
        await BH.apiFetch(`/api/admin/challenges/${chalId}/files`, {
          method: "POST",
          body: fd,
        });
        reloadSoft();
      } catch (err) {
        uploadMsg.textContent = err.message;
        uploadMsg.className = "msg err";
      }
    });
  }

  /* Delete File */
  document.querySelectorAll("[data-del-file]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-del-file");
      try {
        await BH.apiFetch(`/api/admin/files/${id}`, { method: "DELETE" });
        reloadSoft();
      } catch (err) {
        alert(err.message);
      }
    });
  });

  /* Add Hint */
  const hintForm = document.getElementById("hint-form");
  const hintMsg = document.getElementById("hint-msg");
  if (hintForm) {
    hintForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const chalId = document.getElementById("h-chal-id").value;
      const payload = {
        content: document.getElementById("h-content").value,
        cost: Number(document.getElementById("h-cost").value || 0),
        order: Number(document.getElementById("h-order").value || 1),
      };
      try {
        await BH.apiFetch(`/api/admin/challenges/${chalId}/hints`, {
          method: "POST",
          body: JSON.stringify(payload),
        });
        reloadSoft();
      } catch (err) {
        hintMsg.textContent = err.message;
        hintMsg.className = "msg err";
      }
    });
  }

  /* Delete Hint */
  document.querySelectorAll("[data-del-hint]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-del-hint");
      try {
        await BH.apiFetch(`/api/admin/hints/${id}`, { method: "DELETE" });
        reloadSoft();
      } catch (err) {
        alert(err.message);
      }
    });
  });

  /* User Management */
  document.querySelectorAll("[data-verify-user]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-verify-user");
      try {
        await BH.apiFetch(`/api/admin/users/${id}/verify`, { method: "POST" });
        reloadSoft();
      } catch (err) {
        alert(err.message);
      }
    });
  });

  document.querySelectorAll("[data-unverify-user]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-unverify-user");
      try {
        await BH.apiFetch(`/api/admin/users/${id}/unverify`, { method: "POST" });
        reloadSoft();
      } catch (err) {
        alert(err.message);
      }
    });
  });

  document.querySelectorAll("[data-del-user]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-del-user");
      try {
        await BH.apiFetch(`/api/admin/users/${id}`, { method: "DELETE" });
        reloadSoft();
      } catch (err) {
        alert(err.message);
      }
    });
  });

  const susModal = document.getElementById("suspend-modal");
  const susForm = document.getElementById("suspend-form");
  const susCancelBtn = document.getElementById("sus-cancel-btn");
  const susDaysInput = document.getElementById("sus-days");
  const susReasonInput = document.getElementById("sus-reason");
  const susPreviewEl = document.getElementById("sus-preview");
  const susTargetNameEl = document.getElementById("sus-target-name");
  const susMsgEl = document.getElementById("sus-msg");

  function updateSuspendPreview() {
    if (!susPreviewEl) return;
    const uname = susTargetNameEl ? susTargetNameEl.textContent : "Operator";
    const days = parseInt(susDaysInput?.value || "5", 10) || 0;
    const reason = (susReasonInput?.value || "").trim() || "[Your reason will appear here]";
    if (days > 0) {
      const target = new Date(Date.now() + days * 86400 * 1000);
      const fullDate = target.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
      const shortDate = target.toLocaleDateString("en-GB", { day: "numeric", month: "long" });
      susPreviewEl.textContent =
        `Hi ${uname},\n\n` +
        `Thanks for joining BlackHatters and for the energy you brought. I have to let you know that your account is suspended for ${days} ${days === 1 ? "day" : "days"}, until ${fullDate}.\n\n` +
        `The reason: ${reason}\n\n` +
        `This is not a permanent ban. Your account will be restored on ${shortDate} and your points will return to the scoreboard. If you are an experienced player, we would love to have you help other members, so please talk to us about becoming a challenge author or mentor.\n\n` +
        `If you think this is a mistake, message me and we can talk about it.\n\n` +
        `Thanks for understanding,\nTeam BlackHatters`;
    } else {
      susPreviewEl.textContent = `Hi ${uname},\n\nYour BlackHatters account has been suspended.\n\nThe reason: ${reason}\n\nThanks for understanding,\nTeam BlackHatters`;
    }
  }

  if (susDaysInput) susDaysInput.addEventListener("input", updateSuspendPreview);
  if (susReasonInput) susReasonInput.addEventListener("input", updateSuspendPreview);
  if (susCancelBtn && susModal) {
    susCancelBtn.addEventListener("click", () => susModal.classList.remove("open"));
  }

  if (susForm) {
    susForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const uid = document.getElementById("sus-user-id").value;
      const days = Math.max(0, parseInt(susDaysInput?.value || "5", 10) || 0);
      const reason = (susReasonInput?.value || "").trim();
      try {
        const res = await BH.apiFetch(`/api/admin/users/${uid}/toggle-ban`, {
          method: "POST",
          body: JSON.stringify({ days, reason }),
        });
        if (susMsgEl) {
          susMsgEl.textContent = res.email_sent
            ? "Account suspended and email notification sent."
            : "Account suspended (in-app & login notice active; configure SMTP_* in .env to send emails).";
          susMsgEl.className = "msg ok";
        }
        setTimeout(() => {
          if (susModal) susModal.classList.remove("open");
          reloadSoft();
        }, 700);
      } catch (err) {
        if (susMsgEl) {
          susMsgEl.textContent = err.message;
          susMsgEl.className = "msg err";
        }
      }
    });
  }

  document.querySelectorAll("[data-ban-user]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-ban-user");
      const isBanned = btn.getAttribute("data-ban-state") === "1";
      const uname = btn.getAttribute("data-ban-name") || `User #${id}`;
      if (isBanned || !susModal) {
        try {
          await BH.apiFetch(`/api/admin/users/${id}/toggle-ban`, { method: "POST" });
          reloadSoft();
        } catch (err) {
          alert(err.message);
        }
        return;
      }
      document.getElementById("sus-user-id").value = id;
      if (susTargetNameEl) susTargetNameEl.textContent = uname;
      if (susDaysInput) susDaysInput.value = "5";
      if (susReasonInput) susReasonInput.value = "";
      if (susMsgEl) {
        susMsgEl.textContent = "";
        susMsgEl.className = "msg";
      }
      updateSuspendPreview();
      susModal.classList.add("open");
    });
  });

  document.querySelectorAll("[data-role-user]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-role-user");
      try {
        await BH.apiFetch(`/api/admin/users/${id}/toggle-role`, { method: "POST" });
        reloadSoft();
      } catch (err) {
        alert(err.message);
      }
    });
  });

  document.querySelectorAll("[data-reset-pw]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-reset-pw");
      const newPw = prompt("Enter new password (min 6 characters):");
      if (!newPw) return;
      try {
        await BH.apiFetch(`/api/admin/users/${id}/reset-password`, {
          method: "POST",
          body: JSON.stringify({ new_password: newPw }),
        });
        alert("Password reset successfully.");
      } catch (err) {
        alert(err.message);
      }
    });
  });

  document.querySelectorAll("[data-ban-team]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-ban-team");
      try {
        await BH.apiFetch(`/api/admin/teams/${id}/toggle-ban`, { method: "POST" });
        reloadSoft();
      } catch (err) {
        alert(err.message);
      }
    });
  });

  /* Submissions Live Search Filter */
  const subSearch = document.getElementById("sub-search");
  if (subSearch) {
    subSearch.addEventListener("input", () => {
      const q = subSearch.value.trim().toLowerCase();
      document.querySelectorAll("#sub-tbody tr").forEach((tr) => {
        tr.style.display = tr.textContent.toLowerCase().includes(q) ? "" : "none";
      });
    });
  }

  /* Competition Config & AI Settings */
  const cfgForm = document.getElementById("config-form");
  const cfgMsg = document.getElementById("config-msg");
  if (cfgForm) {
    cfgForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const payload = {
        title: document.getElementById("cfg-title").value,
        user_mode: document.getElementById("cfg-mode").value,
        is_paused: document.getElementById("cfg-paused").checked,
        is_frozen: document.getElementById("cfg-frozen").checked,
        start_time: document.getElementById("cfg-start").value,
        end_time: document.getElementById("cfg-end").value,
        ai_hints_enabled: document.getElementById("cfg-ai-enabled").checked,
        require_kali_for_challenges: document.getElementById("cfg-require-kali") ? document.getElementById("cfg-require-kali").checked : true,
        ai_hint_cost: Number(document.getElementById("cfg-ai-cost").value || 5),
        ai_hint_limit_per_user: Number(document.getElementById("cfg-ai-limit").value || 5),
        ctf_rules: document.getElementById("cfg-rules").value,
      };
      try {
        await BH.apiFetch("/api/admin/config", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        cfgMsg.textContent = "Configuration saved.";
        cfgMsg.className = "msg ok";
        setTimeout(() => reloadSoft(), 600);
      } catch (err) {
        cfgMsg.textContent = err.message;
        cfgMsg.className = "msg err";
      }
    });
  }

  const quickStartBtn = document.getElementById("btn-start-now");
  if (quickStartBtn) {
    quickStartBtn.addEventListener("click", async () => {
      await BH.apiFetch("/api/admin/config", {
        method: "POST",
        body: JSON.stringify({
          is_paused: false,
          start_time: new Date().toISOString().slice(0, 19),
        }),
      });
      reloadSoft();
    });
  }

  const quickStopBtn = document.getElementById("btn-stop-now");
  if (quickStopBtn) {
    quickStopBtn.addEventListener("click", async () => {
      await BH.apiFetch("/api/admin/config", {
        method: "POST",
        body: JSON.stringify({
          end_time: new Date().toISOString().slice(0, 19),
        }),
      });
      reloadSoft();
    });
  }

  const clearTimerBtn = document.getElementById("btn-clear-timer");
  if (clearTimerBtn) {
    clearTimerBtn.addEventListener("click", async () => {
      await BH.apiFetch("/api/admin/config", {
        method: "POST",
        body: JSON.stringify({ start_time: "", end_time: "", is_paused: false }),
      });
      reloadSoft();
    });
  }

  /* Broadcast Alert / Notification */
  const chalSearch = document.getElementById("chal-search");
  if (chalSearch) {
    chalSearch.addEventListener("input", () => {
      const q = chalSearch.value.trim().toLowerCase();
      document.querySelectorAll("#chal-tbody tr").forEach((tr) => {
        tr.style.display = tr.textContent.toLowerCase().includes(q) ? "" : "none";
      });
    });
  }

  const userSearch = document.getElementById("user-search");
  if (userSearch) {
    userSearch.addEventListener("input", () => {
      const q = userSearch.value.trim().toLowerCase();
      document.querySelectorAll("#user-tbody tr").forEach((tr) => {
        tr.style.display = tr.textContent.toLowerCase().includes(q) ? "" : "none";
      });
    });
  }

  const broadcastForm = document.getElementById("broadcast-form");
  const broadcastMsg = document.getElementById("broadcast-msg");
  if (broadcastForm) {
    broadcastForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const targetRaw = document.getElementById("b-target").value;
      const payload = {
        kind: document.getElementById("b-kind").value,
        severity: document.getElementById("b-severity").value,
        title: document.getElementById("b-title").value,
        message: document.getElementById("b-message").value,
        target_user_id: targetRaw ? Number(targetRaw) : null,
      };
      try {
        await BH.apiFetch("/api/admin/notifications", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        broadcastMsg.textContent = "Broadcast sent.";
        broadcastMsg.className = "msg ok";
        setTimeout(() => reloadSoft(), 500);
      } catch (err) {
        broadcastMsg.textContent = err.message;
        broadcastMsg.className = "msg err";
      }
    });
  }

  document.querySelectorAll("[data-del-notif]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-del-notif");
      try {
        await BH.apiFetch(`/api/admin/notifications/${id}`, { method: "DELETE" });
        reloadSoft();
      } catch (err) {
        alert(err.message);
      }
    });
  });

  /* 9. Bulk Challenge Import (JSON / CSV) */
  const bulkForm = document.getElementById("bulk-import-form");
  const bulkMsg = document.getElementById("bulk-msg");
  const bulkSampleBtn = document.getElementById("bulk-sample-btn");

  if (bulkSampleBtn) {
    bulkSampleBtn.addEventListener("click", () => {
      const sample = [
        {
          title: "Sample Web Challenge",
          category: "WEB",
          description: "Inspect the response headers for the hidden flag.",
          points: 100,
          flag: "BH{sample_header_flag}",
          flag_type: "static",
          is_hidden: false,
          hints: [
            { content: "Open browser DevTools -> Network tab.", cost: 10 },
          ],
        },
        {
          title: "Sample Crypto Challenge",
          category: "CRYPTO",
          description: "Decode the Base64 string: Qkh7c2FtcGxlX2NyeXB0b30=",
          points: 150,
          flag: "BH{sample_crypto}",
          flag_type: "static",
          hints: ["Use base64 -d in terminal."],
        },
      ];
      const blob = new Blob([JSON.stringify(sample, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "blackhatters_challenges_sample.json";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    });
  }

  if (bulkForm) {
    bulkForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const fInput = document.getElementById("bulk-file");
      if (!fInput || !fInput.files || !fInput.files.length) return;
      const fd = new FormData();
      fd.append("file", fInput.files[0]);
      try {
        const res = await BH.apiFetch("/api/admin/challenges/bulk-import", {
          method: "POST",
          body: fd,
        });
        const errSuffix = res.errors && res.errors.length ? ` (${res.errors.length} skipped: ${res.errors[0]})` : "";
        bulkMsg.textContent = `Imported ${res.imported} challenge(s).${errSuffix}`;
        bulkMsg.className = "msg ok";
        setTimeout(() => reloadSoft(), 700);
      } catch (err) {
        bulkMsg.textContent = err.message;
        bulkMsg.className = "msg err";
      }
    });
  }

  /* 10. Upcoming Events Manager */
  const eventForm = document.getElementById("event-form");
  const eventMsg = document.getElementById("event-msg");
  const evResetBtn = document.getElementById("ev-reset-btn");
  const evRemoveWrap = document.getElementById("ev-remove-img-wrap");
  const evTypePreset = document.getElementById("ev-type-preset");
  const evMemberChips = document.getElementById("ev-member-chips");
  const evTeamSlotsHidden = document.getElementById("ev-team-slots");
  const evUserPick = document.getElementById("ev-user-pick");
  const evCustomMember = document.getElementById("ev-custom-member");
  const evAddMemberBtn = document.getElementById("ev-add-member-btn");
  let evMembers = [];

  function renderEventMembers(syncFilled = false) {
    if (!evMemberChips || !evTeamSlotsHidden) return;
    evTeamSlotsHidden.value = evMembers.join(", ");
    evMemberChips.innerHTML = "";
    evMembers.forEach((name, idx) => {
      const chip = document.createElement("span");
      chip.className = "cyber-tag";
      chip.style.cssText = "display:inline-flex; align-items:center; gap:6px; padding:4px 10px;";
      const lbl = document.createElement("span");
      lbl.textContent = name;
      const rm = document.createElement("button");
      rm.type = "button";
      rm.textContent = "×";
      rm.style.cssText = "background:none; border:0; color:var(--red); cursor:pointer; font-weight:700; padding:0 2px;";
      rm.addEventListener("click", () => {
        evMembers.splice(idx, 1);
        renderEventMembers(true);
      });
      chip.appendChild(lbl);
      chip.appendChild(rm);
      evMemberChips.appendChild(chip);
    });
    if (syncFilled) {
      const filledEl = document.getElementById("ev-filled-spots");
      if (filledEl) filledEl.value = String(evMembers.length);
    }
  }

  function addEventMember(rawName) {
    const clean = (rawName || "").trim();
    if (!clean) return;
    if (!evMembers.some((m) => m.toLowerCase() === clean.toLowerCase())) {
      evMembers.push(clean);
      renderEventMembers(true);
    }
  }

  if (evAddMemberBtn) {
    evAddMemberBtn.addEventListener("click", () => {
      const custom = evCustomMember ? evCustomMember.value.trim() : "";
      const picked = evUserPick ? evUserPick.value.trim() : "";
      if (custom) {
        addEventMember(custom);
        evCustomMember.value = "";
      } else if (picked) {
        addEventMember(picked);
        evUserPick.value = "";
      }
    });
  }

  if (evUserPick) {
    evUserPick.addEventListener("change", () => {
      if (evUserPick.value) {
        addEventMember(evUserPick.value);
        evUserPick.value = "";
      }
    });
  }

  if (evTypePreset) {
    evTypePreset.addEventListener("change", () => {
      const isExt = evTypePreset.value === "external";
      document.getElementById("ev-hosted").checked = !isExt;
      document.getElementById("ev-allow-reg").checked = !isExt;
      document.getElementById("ev-badge").value = isExt
        ? "Organized by another campus"
        : "Hosted by Black Hatters";
      if (!document.getElementById("ev-id").value) {
        document.getElementById("ev-total-spots").value = isExt ? "4" : "60";
      }
    });
  }

  function resetEventForm() {
    if (!eventForm) return;
    eventForm.reset();
    document.getElementById("ev-id").value = "";
    document.getElementById("ev-submit-btn").textContent = "Save Event";
    if (evResetBtn) evResetBtn.classList.add("hidden");
    if (evRemoveWrap) evRemoveWrap.classList.add("hidden");
    if (evTypePreset) evTypePreset.value = "hosted";
    evMembers = [];
    renderEventMembers(false);
  }
  if (evResetBtn) evResetBtn.addEventListener("click", resetEventForm);

  if (eventForm) {
    eventForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const editId = document.getElementById("ev-id").value;
      const fd = new FormData();
      fd.append("title", document.getElementById("ev-title").value);
      fd.append("description", document.getElementById("ev-desc").value);
      fd.append("badge_text", document.getElementById("ev-badge").value);
      fd.append("is_hosted", document.getElementById("ev-hosted").checked ? "true" : "false");
      fd.append("event_date_label", document.getElementById("ev-date-label").value);
      fd.append("countdown_iso", document.getElementById("ev-countdown").value);
      fd.append("total_spots", document.getElementById("ev-total-spots").value || "60");
      fd.append("filled_spots", document.getElementById("ev-filled-spots").value || "0");
      fd.append("team_slots", document.getElementById("ev-team-slots").value || "");
      fd.append("allow_registration", document.getElementById("ev-allow-reg").checked ? "true" : "false");
      if (editId) {
        const rmImg = document.getElementById("ev-remove-img");
        fd.append("remove_image", rmImg && rmImg.checked ? "true" : "false");
      }
      const imgFile = document.getElementById("ev-image");
      if (imgFile && imgFile.files && imgFile.files.length) {
        fd.append("image", imgFile.files[0]);
      }

      try {
        await BH.apiFetch(editId ? `/api/admin/events/${editId}` : "/api/admin/events", {
          method: editId ? "PUT" : "POST",
          body: fd,
        });
        eventMsg.textContent = editId ? "Event updated." : "Event created.";
        eventMsg.className = "msg ok";
        setTimeout(() => reloadSoft(), 500);
      } catch (err) {
        eventMsg.textContent = err.message;
        eventMsg.className = "msg err";
      }
    });
  }

  document.querySelectorAll("[data-edit-event]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.getElementById("ev-id").value = btn.getAttribute("data-edit-event") || "";
      document.getElementById("ev-title").value = btn.getAttribute("data-ev-title") || "";
      document.getElementById("ev-desc").value = btn.getAttribute("data-ev-desc") || "";
      document.getElementById("ev-badge").value = btn.getAttribute("data-ev-badge") || "";
      document.getElementById("ev-hosted").checked = btn.getAttribute("data-ev-hosted") === "1";
      document.getElementById("ev-date-label").value = btn.getAttribute("data-ev-date") || "";
      document.getElementById("ev-countdown").value = btn.getAttribute("data-ev-cd") || "";
      document.getElementById("ev-total-spots").value = btn.getAttribute("data-ev-total") || "60";
      document.getElementById("ev-filled-spots").value = btn.getAttribute("data-ev-filled") || "0";
      document.getElementById("ev-allow-reg").checked = btn.getAttribute("data-ev-reg") === "1";
      let slotsArr = [];
      try {
        const parsed = JSON.parse(btn.getAttribute("data-ev-slots") || "[]");
        if (Array.isArray(parsed)) slotsArr = parsed.map(String);
      } catch {
        slotsArr = [];
      }
      evMembers = slotsArr;
      renderEventMembers(false);
      if (evTypePreset) {
        evTypePreset.value = document.getElementById("ev-hosted").checked ? "hosted" : "external";
      }
      const hasImg = Boolean(btn.getAttribute("data-ev-img"));
      if (evRemoveWrap) evRemoveWrap.classList.toggle("hidden", !hasImg);
      const rmImg = document.getElementById("ev-remove-img");
      if (rmImg) rmImg.checked = false;
      document.getElementById("ev-submit-btn").textContent = "Update Event";
      if (evResetBtn) evResetBtn.classList.remove("hidden");
      eventForm.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  });

  document.querySelectorAll("[data-del-event]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-del-event");
      if (!confirm("Delete this upcoming event?")) return;
      try {
        await BH.apiFetch(`/api/admin/events/${id}`, { method: "DELETE" });
        reloadSoft();
      } catch (err) {
        alert(err.message);
      }
    });
  });

  /* 11. User-Submitted Challenges Review Queue */
  document.querySelectorAll("[data-test-sub-flag]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-test-sub-flag");
      const inp = document.getElementById(`test-flag-in-${id}`);
      const resEl = document.getElementById(`test-flag-res-${id}`);
      if (!inp || !inp.value.trim()) return;
      try {
        const res = await BH.apiFetch(`/api/admin/challenge-submissions/${id}/test-flag`, {
          method: "POST",
          body: JSON.stringify({ flag: inp.value.trim() }),
        });
        if (resEl) {
          resEl.textContent = res.matched ? "MATCHED" : "NO MATCH";
          resEl.style.color = res.matched ? "var(--green)" : "var(--red)";
        }
      } catch (err) {
        if (resEl) {
          resEl.textContent = err.message;
          resEl.style.color = "var(--red)";
        }
      }
    });
  });

  document.querySelectorAll("[data-approve-sub]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-approve-sub");
      if (!confirm("Approve and publish this challenge to the live Arena?")) return;
      try {
        await BH.apiFetch(`/api/admin/challenge-submissions/${id}/approve`, { method: "POST" });
        reloadSoft();
      } catch (err) {
        alert(err.message);
      }
    });
  });

  document.querySelectorAll("[data-reject-sub]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-reject-sub");
      const feedback = prompt("Optional reason for rejection (points will be refunded to the user):", "");
      if (feedback === null) return;
      try {
        await BH.apiFetch(`/api/admin/challenge-submissions/${id}/reject`, {
          method: "POST",
          body: JSON.stringify({ feedback }),
        });
        reloadSoft();
      } catch (err) {
        alert(err.message);
      }
    });
  });

  const extAllCb = document.getElementById("ext-user-all");
  const extBtn = document.getElementById("ext-exp-btn");
  const extResetBtn = document.getElementById("ext-reset-btn");
  const extDaysInp = document.getElementById("ext-exp-days");
  const extMsgEl = document.getElementById("ext-exp-msg");

  if (extAllCb) {
    extAllCb.addEventListener("change", () => {
      document.querySelectorAll(".ext-user-cb").forEach((cb) => {
        cb.checked = extAllCb.checked;
      });
    });
  }

  function getSelectedExtUserIds() {
    return Array.from(document.querySelectorAll(".ext-user-cb:checked")).map((cb) => Number(cb.value));
  }

  function clearExtCheckboxes() {
    if (extAllCb) extAllCb.checked = false;
    document.querySelectorAll(".ext-user-cb").forEach((cb) => {
      cb.checked = false;
    });
  }

  if (extBtn) {
    extBtn.addEventListener("click", async () => {
      const userIds = getSelectedExtUserIds();
      const days = Math.max(1, parseInt(extDaysInp?.value || "5", 10) || 5);
      if (!userIds.length) {
        if (extMsgEl) {
          extMsgEl.textContent = "Select at least one user checkbox first.";
          extMsgEl.className = "msg err";
        }
        return;
      }
      try {
        const res = await BH.apiFetch("/api/admin/users/extend-expired", {
          method: "POST",
          body: JSON.stringify({ user_ids: userIds, days }),
        });
        clearExtCheckboxes();
        if (extMsgEl) {
          extMsgEl.textContent = `Extended ${res.challenges_extended} expired challenge(s) by +${res.days} days for ${res.users_updated} user(s).`;
          extMsgEl.className = "msg ok";
        }
      } catch (err) {
        if (extMsgEl) {
          extMsgEl.textContent = err.message;
          extMsgEl.className = "msg err";
        }
      }
    });
  }

  if (extResetBtn) {
    extResetBtn.addEventListener("click", async () => {
      const userIds = getSelectedExtUserIds();
      if (!userIds.length) {
        if (extMsgEl) {
          extMsgEl.textContent = "Select at least one user checkbox first.";
          extMsgEl.className = "msg err";
        }
        return;
      }
      if (!confirm(`Reset all added challenge days for ${userIds.length} selected user(s)?`)) return;
      try {
        const res = await BH.apiFetch("/api/admin/users/reset-extensions", {
          method: "POST",
          body: JSON.stringify({ user_ids: userIds }),
        });
        clearExtCheckboxes();
        if (extMsgEl) {
          extMsgEl.textContent = `Reset ${res.extensions_removed} challenge extension(s) for ${res.users_reset} user(s).`;
          extMsgEl.className = "msg ok";
        }
      } catch (err) {
        if (extMsgEl) {
          extMsgEl.textContent = err.message;
          extMsgEl.className = "msg err";
        }
      }
    });
  }

  /* 12. Suspension Appeals (Admin Only) */
  document.querySelectorAll("[data-approve-appeal]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-approve-appeal");
      try {
        await BH.apiFetch(`/api/admin/appeals/${id}/approve`, { method: "POST" });
        reloadSoft();
      } catch (err) {
        alert(err.message);
      }
    });
  });

  document.querySelectorAll("[data-dismiss-appeal]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-dismiss-appeal");
      try {
        await BH.apiFetch(`/api/admin/appeals/${id}/dismiss`, { method: "POST" });
        reloadSoft();
      } catch (err) {
        alert(err.message);
      }
    });
  });
})(window.BH);
