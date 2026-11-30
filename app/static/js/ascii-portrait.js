/**
 * BlackHatters // Full-Viewport Interactive ASCII Portrait Backdrop
 * Fills the entire screen seamlessly with cursor repulsion and green scan sweep.
 */

(function () {
  "use strict";

  const cv = document.getElementById("ascii");
  if (!cv) return;

  const reduce = window.BH ? window.BH.reduceMotion : false;
  const sig = window.BH && window.BH.getPageSignal ? window.BH.getPageSignal() : undefined;
  let stopped = false;
  let rafId = 0;
  if (window.BH && window.BH.onCleanup) {
    window.BH.onCleanup(() => {
      stopped = true;
      cancelAnimationFrame(rafId);
    });
  }
  const cx = cv.getContext("2d");
  const CH = " .:-=+*#%@";
  const img = new Image();
  img.src = "/static/img/hacker-hero.png";

  let cols = 0;
  let rows = 0;
  let viewW = 0;
  let viewH = 0;
  let lum = [];
  const mouse = { x: -1, y: -1 };
  const t0 = performance.now();
  let ready = false;

  function build() {
    if (!img.complete || !img.naturalWidth || viewW === 0 || viewH === 0) return;

    const cell = Math.max(8, Math.round(viewW / 150));
    cols = Math.max(40, Math.floor(viewW / cell));
    rows = Math.max(24, Math.floor(viewH / (cell * 1.15)));

    const off = document.createElement("canvas");
    off.width = cols;
    off.height = rows;
    const oc = off.getContext("2d");
    oc.fillStyle = "#000000";
    oc.fillRect(0, 0, cols, rows);

    // Cover full viewport in true pixel aspect ratio without vertical stretching or edge seams
    const isGate = document.body.getAttribute("data-page") === "gate";
    const cw = viewW / cols;
    const chh = viewH / rows;
    const s = Math.max(viewW / img.naturalWidth, viewH / img.naturalHeight);
    const w = (img.naturalWidth * s) / cw;
    const h = (img.naturalHeight * s) / chh;
    const maxShift = Math.max(0, (w - cols) / 2);
    const shiftX = isGate && viewW >= 960 ? -Math.min(cols * 0.14, maxShift) : 0;
    oc.drawImage(img, (cols - w) / 2 + shiftX, (rows - h) / 2, w, h);

    let data;
    try {
      data = oc.getImageData(0, 0, cols, rows).data;
    } catch {
      return;
    }

    lum = [];
    for (let i = 0; i < cols * rows; i++) {
      const L = (data[i * 4] * 0.3 + data[i * 4 + 1] * 0.59 + data[i * 4 + 2] * 0.11) / 255;
      lum.push(Math.min(1, Math.pow(L, 0.85) * 1.2));
    }
    ready = true;
  }

  function sizeCanvas() {
    viewW = window.innerWidth;
    viewH = window.innerHeight;
    const d = window.devicePixelRatio || 1;
    cv.width = viewW * d;
    cv.height = viewH * d;
    cx.setTransform(d, 0, 0, d, 0, 0);
    build();
  }

  img.onload = sizeCanvas;
  window.addEventListener("resize", sizeCanvas, { signal: sig });
  sizeCanvas();

  window.addEventListener("mousemove", (e) => {
    mouse.x = (e.clientX / Math.max(1, viewW)) * cols;
    mouse.y = (e.clientY / Math.max(1, viewH)) * rows;
  }, { signal: sig });
  window.addEventListener("mouseleave", () => {
    mouse.x = -1;
  }, { signal: sig });

  function draw(now) {
    if (stopped) return;
    cx.clearRect(0, 0, viewW, viewH);
    if (ready) {
      const t = (now - t0) / 1000;
      const cw = viewW / cols;
      const chh = viewH / rows;
      const reveal = reduce ? 2 : Math.min(1.4, t / 1.8);
      cx.font = `bold ${(chh * 1.05).toFixed(1)}px Consolas, monospace`;
      cx.textBaseline = "top";

      for (let y = 0; y < rows; y++) {
        if (y / rows > reveal) break;
        for (let x = 0; x < cols; x++) {
          let L = lum[y * cols + x];
          if (L < 0.05) continue;
          let dx = 0;
          let dy = 0;
          if (mouse.x >= 0) {
            const m = Math.hypot(x - mouse.x, y - mouse.y);
            if (m < 10) {
              const f = (10 - m) / 10;
              dx = (x - mouse.x) * f * 0.9;
              dy = (y - mouse.y) * f * 0.9;
              L = Math.min(1, L + f * 0.45);
            }
          }
          const flick = reduce ? 0 : Math.sin(t * 2.8 + x * 0.3 + y * 0.45) * 0.1 + (Math.random() < 0.0025 ? 0.45 : 0);
          const lv = Math.max(0, Math.min(0.999, L + flick));
          const edge = Math.max(0, 1 - Math.abs(y / rows - reveal) * 14);
          cx.fillStyle = edge > 0 ? "#22c55e" : `rgba(255,255,255,${(0.18 + lv * 0.72).toFixed(2)})`;
          cx.fillText(CH[Math.floor(lv * CH.length)], (x + dx) * cw, (y + dy) * chh);
        }
      }

      if (!reduce && Math.random() < 0.015) {
        const sy = Math.random() * viewH;
        const sh = 8 + Math.random() * 24;
        const dpr = window.devicePixelRatio || 1;
        cx.drawImage(
          cv,
          0,
          sy * dpr,
          cv.width,
          sh * dpr,
          (Math.random() - 0.5) * 24,
          sy,
          viewW,
          sh
        );
      }
    }
    if (!stopped) rafId = requestAnimationFrame(draw);
  }

  rafId = requestAnimationFrame(draw);
})();
