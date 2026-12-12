/**
 * BlackHatters // Challenge Arena List Controller (CSP-safe, PJAX-safe)
 * Live expiry ring progress, ALL / SOLVED / EXPIRED & category filtering, Kali-lock guard.
 */

(function (BH) {
  "use strict";

  const mainFilterBar = document.getElementById("main-filter-bar");
  const catFilterBar = document.getElementById("cat-filter-bar");
  if (!mainFilterBar && !document.querySelector(".chal[data-id]")) return;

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
  }

  tickExpiries();
  const tickTimer = setInterval(tickExpiries, 1000);
  if (BH && BH.onCleanup) BH.onCleanup(() => clearInterval(tickTimer));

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

  document.querySelectorAll(".chal[data-id]").forEach((card) => {
    card.addEventListener("click", (e) => {
      if (card.classList.contains("locked-kali")) {
        e.preventDefault();
        alert("Challenges are locked. Please log in from a Kali Linux browser to open challenges.");
        return;
      }
      if (card.classList.contains("exp") && !card.classList.contains("done")) {
        e.preventDefault();
      }
    });
  });
})(window.BH);
