/**
 * BlackHatters // Alerts & Notifications Page Actions
 */

(function (BH) {
  "use strict";

  const markBtn = document.getElementById("btn-mark-read");
  if (markBtn) {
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
  }

  const filterBtns = document.querySelectorAll("[data-alert-filter]");
  const cards = document.querySelectorAll("#alerts-list .al-card");
  if (filterBtns.length && cards.length) {
    filterBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        filterBtns.forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        const mode = btn.getAttribute("data-alert-filter");
        cards.forEach((card) => {
          if (mode === "all") {
            card.style.display = "";
          } else if (mode === "security") {
            card.style.display = card.getAttribute("data-sec") === "1" ? "" : "none";
          } else if (mode === "direct") {
            card.style.display = card.getAttribute("data-direct") === "1" ? "" : "none";
          }
        });
      });
    });
  }
})(window.BH);
