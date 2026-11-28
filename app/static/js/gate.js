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
      msgEl.textContent = err.message || "Authentication failed.";
      msgEl.className = "msg err";
    } finally {
      submitBtn.disabled = false;
    }
  });
})(window.BH);
