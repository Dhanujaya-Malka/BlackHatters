/**
 * BlackHatters // Threats, Rules of Engagement & Session Monitor (CSP-safe)
 */

(function (BH) {
  "use strict";

  function reloadPage() {
    if (BH.navigate) BH.navigate(window.location.pathname, false);
    else window.location.reload();
  }

  /* 1. Rules Acceptance Checkbox */
  const agreeWrap = document.getElementById("th-agree-wrap");
  const agreeCb = document.getElementById("th-agree-cb");
  if (agreeCb && agreeWrap) {
    try {
      if (localStorage.getItem("bh_rules_accepted") === "1") {
        agreeCb.checked = true;
        agreeWrap.classList.add("done");
      }
    } catch {
      // Ignore storage errors
    }
    agreeCb.addEventListener("change", () => {
      agreeWrap.classList.toggle("done", agreeCb.checked);
      try {
        localStorage.setItem("bh_rules_accepted", agreeCb.checked ? "1" : "0");
      } catch {
        // Ignore storage errors
      }
    });
  }

  /* 2. Filter Tabs (All / Unresolved / Resolved) */
  const filterBtns = document.querySelectorAll("[data-th-filter]");
  const warningCards = document.querySelectorAll("#th-list .th-w");
  if (filterBtns.length && warningCards.length) {
    filterBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        filterBtns.forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        const mode = btn.getAttribute("data-th-filter");
        warningCards.forEach((card) => {
          const isRes = card.getAttribute("data-resolved") === "1";
          if (mode === "all") card.style.display = "";
          else if (mode === "open") card.style.display = isRes ? "none" : "";
          else card.style.display = isRes ? "" : "none";
        });
      });
    });
  }

  /* 3. View Matching Rule Highlight */
  document.querySelectorAll("[data-view-rule]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const num = btn.getAttribute("data-view-rule") || "1";
      const target = document.getElementById(`rule${num}`);
      if (!target) return;
      target.scrollIntoView({ behavior: "smooth", block: "center" });
      target.classList.add("hl");
      setTimeout(() => target.classList.remove("hl"), 1800);
    });
  });

  /* 4. Admin Actions (Resolve / Delete / Suspend / Revoke Session) */
  document.querySelectorAll("[data-resolve-threat]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-resolve-threat");
      try {
        await BH.apiFetch(`/api/admin/threats/${id}/resolve`, { method: "POST" });
        if (BH.refreshNotifications) BH.refreshNotifications(false);
        reloadPage();
      } catch (err) {
        alert(err.message || "Failed to resolve threat.");
      }
    });
  });

  document.querySelectorAll("[data-del-threat]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = btn.getAttribute("data-del-threat");
      try {
        await BH.apiFetch(`/api/admin/threats/${id}`, { method: "DELETE" });
        if (BH.refreshNotifications) BH.refreshNotifications(false);
        reloadPage();
      } catch (err) {
        alert(err.message || "Failed to delete threat log.");
      }
    });
  });

  document.querySelectorAll("[data-ban-user]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const userId = btn.getAttribute("data-ban-user");
      try {
        await BH.apiFetch(`/api/admin/users/${userId}/toggle-ban`, { method: "POST" });
        reloadPage();
      } catch (err) {
        alert(err.message || "Failed to suspend operator.");
      }
    });
  });

  document.querySelectorAll("[data-revoke-session]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const sessId = btn.getAttribute("data-revoke-session");
      try {
        await BH.apiFetch(`/api/admin/sessions/${sessId}/revoke`, { method: "POST" });
        reloadPage();
      } catch (err) {
        alert(err.message || "Failed to revoke session.");
      }
    });
  });
})(window.BH);
