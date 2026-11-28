/**
 * BlackHatters // Profile & Team Management Controller
 */

(function (BH) {
  "use strict";

  const createForm = document.getElementById("team-create-form");
  const joinForm = document.getElementById("team-join-form");
  const teamMsg = document.getElementById("team-msg");

  if (createForm) {
    createForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const teamName = (document.getElementById("t-create-name")?.value || "").trim();
      if (!teamName) return;
      try {
        await BH.apiFetch("/api/profile/team", {
          method: "POST",
          body: JSON.stringify({ action: "create", team_name: teamName }),
        });
        if (BH.navigate) BH.navigate(window.location.pathname);
        else window.location.reload();
      } catch (err) {
        if (teamMsg) {
          teamMsg.textContent = err.message;
          teamMsg.className = "msg err";
        }
      }
    });
  }

  if (joinForm) {
    joinForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const inviteCode = (document.getElementById("t-join-code")?.value || "").trim();
      if (!inviteCode) return;
      try {
        await BH.apiFetch("/api/profile/team", {
          method: "POST",
          body: JSON.stringify({ action: "join", invite_code: inviteCode }),
        });
        if (BH.navigate) BH.navigate(window.location.pathname);
        else window.location.reload();
      } catch (err) {
        if (teamMsg) {
          teamMsg.textContent = err.message;
          teamMsg.className = "msg err";
        }
      }
    });
  }
})(window.BH);
