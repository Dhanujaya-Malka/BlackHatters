/**
 * BlackHatters // Alerts & Notifications Page Actions
 */

(function (BH) {
  "use strict";

  const markBtn = document.getElementById("btn-mark-read");
  if (!markBtn) return;

  markBtn.addEventListener("click", async () => {
    const kind = markBtn.getAttribute("data-kind") || null;
    try {
      await BH.apiFetch("/api/notifications/read-all", {
        method: "POST",
        body: JSON.stringify({ kind }),
      });
      if (BH.navigate) BH.navigate(window.location.pathname);
      else window.location.reload();
    } catch (err) {
      alert(err.message || "Failed to update read status.");
    }
  });
})(window.BH);
