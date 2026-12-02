/**
 * BlackHatters // Hidden Access Gate Authentication Controller
 */

(function (BH) {
  "use strict";

  const form = document.getElementById("gate-form");
  if (!form) return;

  const tabLogin = document.getElementById("tab-login");
  const tabRegister = document.getElementById("tab-register");
  const emailWrap = document.getElementById("email-wrap");
  const teamWrap = document.getElementById("team-wrap");
  const submitBtn = document.getElementById("gate-submit");
  const msgEl = document.getElementById("gate-msg");
  const appealBox = document.getElementById("appeal-box");
  const appealMsgInput = document.getElementById("g-appeal-msg");
  const appealBtn = document.getElementById("g-appeal-btn");
  const appealStatusEl = document.getElementById("g-appeal-status");

  let mode = "login";

  function setMode(nextMode) {
    mode = nextMode;
    const isReg = mode === "register";
    if (tabLogin) tabLogin.classList.toggle("active", !isReg);
    if (tabRegister) tabRegister.classList.toggle("active", isReg);
    if (emailWrap) emailWrap.classList.toggle("hidden", !isReg);
    if (teamWrap) teamWrap.classList.toggle("hidden", !isReg);
    const emailInput = document.getElementById("g-email");
    if (emailInput) emailInput.required = isReg;
    if (submitBtn) submitBtn.textContent = isReg ? "Initialize Account" : "Authenticate";
    if (msgEl) {
      msgEl.textContent = "";
      msgEl.className = "msg";
    }
  }

  if (tabLogin) tabLogin.addEventListener("click", () => setMode("login"));
  if (tabRegister) tabRegister.addEventListener("click", () => setMode("register"));

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const username = (document.getElementById("g-username")?.value || "").trim();
    const password = document.getElementById("g-password")?.value || "";
    const email = (document.getElementById("g-email")?.value || "").trim();
    const teamName = (document.getElementById("g-team-name")?.value || "").trim();
    const inviteCode = (document.getElementById("g-invite-code")?.value || "").trim();

    if (!username || !password) {
      msgEl.textContent = "Callsign and password are required.";
      msgEl.className = "msg err";
      return;
    }

    submitBtn.disabled = true;
    msgEl.textContent = "Verifying credentials...";
    msgEl.className = "msg";

    try {
      let data;
      if (mode === "register") {
        data = await BH.apiFetch("/api/auth/register", {
          method: "POST",
          body: JSON.stringify({
            username,
            email,
            password,
            team_name: teamName || null,
            invite_code: inviteCode || null,
          }),
        });
      } else {
        data = await BH.apiFetch("/api/auth/login", {
          method: "POST",
          body: JSON.stringify({ username, password }),
        });
      }
      if (data && data.pending_verification) {
        const pwInput = document.getElementById("g-password");
        if (pwInput) pwInput.value = "";
        msgEl.textContent =
          data.message ||
          "Registration submitted! An admin must verify your account in the Admin Portal before you can log in.";
        msgEl.className = "msg ok";
        return;
      }
      msgEl.textContent = "Access granted. Entering arena...";
      msgEl.className = "msg ok";
      setTimeout(() => {
        const dest = (data && data.redirect) || "/challenges";
        if (BH.navigate) BH.navigate(dest);
        else window.location.href = dest;
      }, 300);
    } catch (err) {
      const errText = err.message || "Authentication failed.";
      msgEl.textContent = errText;
      msgEl.className = "msg err";
      if (appealBox) {
        const isSuspended = mode === "login" && /suspend/i.test(errText);
        appealBox.classList.toggle("hidden", !isSuspended);
      }
    } finally {
      submitBtn.disabled = false;
    }
  });

  if (appealBtn) {
    appealBtn.addEventListener("click", async () => {
      const username = (document.getElementById("g-username")?.value || "").trim();
      const password = document.getElementById("g-password")?.value || "";
      const message = (appealMsgInput?.value || "").trim();
      if (!username || !password) {
        if (appealStatusEl) {
          appealStatusEl.textContent = "Enter your callsign/email and password above first.";
          appealStatusEl.className = "msg err";
        }
        return;
      }
      if (message.length < 5) {
        if (appealStatusEl) {
          appealStatusEl.textContent = "Please write at least 5 characters.";
          appealStatusEl.className = "msg err";
        }
        return;
      }
      appealBtn.disabled = true;
      try {
        const res = await BH.apiFetch("/api/auth/suspension-appeal", {
          method: "POST",
          body: JSON.stringify({ username, password, message }),
        });
        if (appealStatusEl) {
          appealStatusEl.textContent = res.message || "Your appeal has been sent to Team BlackHatters admins.";
          appealStatusEl.className = "msg ok";
        }
        if (appealMsgInput) appealMsgInput.value = "";
      } catch (err) {
        if (appealStatusEl) {
          appealStatusEl.textContent = err.message || "Failed to send appeal.";
          appealStatusEl.className = "msg err";
        }
      } finally {
        appealBtn.disabled = false;
      }
    });
  }
})(window.BH);
