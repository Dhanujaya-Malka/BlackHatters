/**
 * BlackHatters // Threats & Rules Monitor Actions (CSP-safe external script)
 */

(function (BH) {
  "use strict";

  function reloadPage() {
    if (BH.navigate) BH.navigate(window.location.pathname);
    else window.location.reload();
  }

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
