/**
 * BlackHatters // Profile & Team Management Controller
 */

(function (BH) {
  "use strict";

  const createForm = document.getElementById("team-create-form");
  const joinForm = document.getElementById("team-join-form");
  const teamMsg = document.getElementById("team-msg");
  const avatarInput = document.getElementById("avatar-file-input");
  const bannerInput = document.getElementById("banner-file-input");
  const rmAvatarBtn = document.getElementById("btn-remove-avatar");
  const rmBannerBtn = document.getElementById("btn-remove-banner");
  const mediaMsg = document.getElementById("media-msg");

  async function uploadProfileMedia(kind, file) {
    if (!file) return;
    const fd = new FormData();
    fd.append("kind", kind);
    fd.append("file", file);
    try {
      await BH.apiFetch("/api/profile/media", { method: "POST", body: fd });
      if (BH.navigate) BH.navigate(window.location.pathname, false);
      else window.location.reload();
    } catch (err) {
      if (mediaMsg) {
        mediaMsg.textContent = err.message;
        mediaMsg.className = "msg err";
      }
    }
  }

  async function removeProfileMedia(kind) {
    try {
      await BH.apiFetch(`/api/profile/media/${kind}`, { method: "DELETE" });
      if (BH.navigate) BH.navigate(window.location.pathname, false);
      else window.location.reload();
    } catch (err) {
      if (mediaMsg) {
        mediaMsg.textContent = err.message;
        mediaMsg.className = "msg err";
      }
    }
  }

  if (avatarInput) {
    avatarInput.addEventListener("change", () => {
      if (avatarInput.files && avatarInput.files[0]) uploadProfileMedia("avatar", avatarInput.files[0]);
    });
  }
  if (bannerInput) {
    bannerInput.addEventListener("change", () => {
      if (bannerInput.files && bannerInput.files[0]) uploadProfileMedia("banner", bannerInput.files[0]);
    });
  }
  if (rmAvatarBtn) rmAvatarBtn.addEventListener("click", () => removeProfileMedia("avatar"));
  if (rmBannerBtn) rmBannerBtn.addEventListener("click", () => removeProfileMedia("banner"));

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

  const pwForm = document.getElementById("pw-change-form");
  const pwMsg = document.getElementById("pw-msg");
  if (pwForm) {
    pwForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const mustChange = pwForm.getAttribute("data-must-change") === "1";
      const curPw = document.getElementById("pw-current")?.value || "";
      const newPw = document.getElementById("pw-new")?.value || "";
      const confPw = document.getElementById("pw-confirm")?.value || "";
      if (newPw.length < 6) {
        if (pwMsg) {
          pwMsg.textContent = "New password must be at least 6 characters.";
          pwMsg.className = "msg err";
        }
        return;
      }
      if (newPw !== confPw) {
        if (pwMsg) {
          pwMsg.textContent = "Passwords do not match.";
          pwMsg.className = "msg err";
        }
        return;
      }
      try {
        const res = await BH.apiFetch("/api/auth/change-password", {
          method: "POST",
          body: JSON.stringify({
            current_password: curPw,
            new_password: newPw,
            confirm_password: confPw,
          }),
        });
        if (pwMsg) {
          pwMsg.textContent = "Password updated! You can now use your new password.";
          pwMsg.className = "msg ok";
        }
        pwForm.reset();
        setTimeout(() => {
          if (mustChange) {
            window.location.href = res.redirect || "/challenges";
          } else if (BH.navigate) {
            BH.navigate(window.location.pathname, false);
          } else {
            window.location.reload();
          }
        }, 700);
      } catch (err) {
        if (pwMsg) {
          pwMsg.textContent = err.message;
          pwMsg.className = "msg err";
        }
      }
    });
  }
})(window.BH);
