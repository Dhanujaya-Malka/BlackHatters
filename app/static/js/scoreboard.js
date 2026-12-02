/**
 * BlackHatters // Live Scoreboard & Rank-Over-Time Canvas Chart
 */

(function (BH) {
  "use strict";

  const tbody = document.getElementById("board-body");
  const chartCanvas = document.getElementById("rank-chart");
  const seedEl = document.getElementById("scoreboard-seed");
  const statusEl = document.getElementById("live-status");
  const freezeBanner = document.getElementById("freeze-banner");
  const legendEl = document.getElementById("chart-legend");
  const topCardsEl = document.getElementById("top-cards");
  const statChallengersEl = document.getElementById("stat-challengers");
  const statOnlineEl = document.getElementById("stat-online");

  if (!tbody || !seedEl) return;

  const LINE_COLORS = [
    "#22c55e",
    "#ffffff",
    "#ef4444",
    "rgba(255,255,255,0.75)",
    "rgba(34,197,94,0.68)",
    "rgba(239,68,68,0.68)",
    "rgba(255,255,255,0.48)",
    "rgba(255,255,255,0.3)",
  ];

  let latestData = JSON.parse(seedEl.textContent || "{}");
  let isFirstRender = true;
  const seasonNumEl = document.getElementById("season-num");
  const scDaysEl = document.getElementById("sc-days");
  const scHoursEl = document.getElementById("sc-hours");
  const scMinEl = document.getElementById("sc-min");
  const scSecEl = document.getElementById("sc-sec");

  function tickSeasonCountdown() {
    if (!scDaysEl || !latestData.season_ends_at) return;
    if (seasonNumEl && latestData.season_number) {
      seasonNumEl.textContent = String(latestData.season_number);
    }
    const diffSec = Math.max(0, Math.floor((new Date(latestData.season_ends_at).getTime() - Date.now()) / 1000));
    const pad = (n) => String(n).padStart(2, "0");
    scDaysEl.textContent = pad(Math.floor(diffSec / 86400));
    scHoursEl.textContent = pad(Math.floor((diffSec % 86400) / 3600));
    scMinEl.textContent = pad(Math.floor((diffSec % 3600) / 60));
    scSecEl.textContent = pad(diffSec % 60);
  }
  tickSeasonCountdown();
  setInterval(tickSeasonCountdown, 1000);

  function makeAvatar(name, isOnline, small, avatarUrl) {
    const av = document.createElement("div");
    av.className = small ? "av av-sm" : "av";
    if (avatarUrl) {
      const img = document.createElement("img");
      img.className = "av-img";
      img.src = avatarUrl;
      img.alt = name || "Operator";
      av.appendChild(img);
    } else {
      const initial = (name || "?").trim().charAt(0).toUpperCase() || "?";
      av.appendChild(document.createTextNode(initial));
    }
    const dot = document.createElement("i");
    if (!isOnline) dot.className = "off";
    dot.title = isOnline ? "Online now" : "Offline";
    av.appendChild(dot);
    return av;
  }

  function renderTopCards(rows, myId) {
    if (!topCardsEl) return;
    topCardsEl.innerHTML = "";
    const topFive = rows.slice(0, 5);
    if (topFive.length === 0) {
      const empty = document.createElement("div");
      empty.className = "panel";
      empty.style.gridColumn = "1 / -1";
      empty.style.color = "var(--dim)";
      empty.textContent = "No verified challengers yet. Approved operators appear here live.";
      topCardsEl.appendChild(empty);
      return;
    }

    topFive.forEach((r, idx) => {
      const card = document.createElement("div");
      card.className = "sb-card" + (idx === 0 ? " first" : "") + (r.banner_url ? " has-banner" : "");
      if (r.banner_url) {
        card.style.backgroundImage = `linear-gradient(180deg, rgba(0,0,0,0.45) 0%, rgba(0,0,0,0.88) 100%), url("${r.banner_url}")`;
      }

      const rk = document.createElement("span");
      rk.className = "sb-rk";
      rk.textContent = `#${r.rank}`;

      const av = makeAvatar(r.name, r.is_online, false, r.avatar_url);

      const nm = document.createElement("div");
      nm.className = "sb-nm";
      const isMe = myId && r.id === myId;
      nm.textContent = r.name + (isMe ? " (you)" : "");

      const pts = document.createElement("div");
      pts.className = "sb-pts";
      pts.appendChild(document.createTextNode(String(r.score)));
      const unit = document.createElement("small");
      unit.textContent = "pts";
      pts.appendChild(unit);

      card.append(rk, av, nm, pts);
      topCardsEl.appendChild(card);
    });
  }

  function renderBoard(payload) {
    latestData = payload;
    const rows = payload.scoreboard || [];
    const myId = payload.my_entity_id;

    if (freezeBanner) {
      freezeBanner.classList.toggle("hidden", !payload.is_frozen);
    }
    if (statChallengersEl) {
      statChallengersEl.textContent = String(
        payload.challengers_total != null ? payload.challengers_total : rows.length
      );
    }
    if (statOnlineEl) {
      const onlineCount =
        payload.online_total != null
          ? payload.online_total
          : rows.filter((r) => r.is_online).length;
      statOnlineEl.textContent = String(onlineCount);
    }

    renderTopCards(rows, myId);

    tbody.innerHTML = "";
    if (rows.length === 0) {
      const tr = document.createElement("tr");
      const td = document.createElement("td");
      td.colSpan = 6;
      td.style.color = "var(--dim)";
      td.textContent = "No verified challengers yet. Approved operators appear here live with points.";
      tr.appendChild(td);
      tbody.appendChild(tr);
      drawChart(payload.timeline || []);
      isFirstRender = false;
      return;
    }

    const maxScore = Math.max(1, ...rows.map((r) => r.score));

    rows.forEach((r, idx) => {
      const tr = document.createElement("tr");
      const isMe = myId && r.id === myId;
      tr.className = (isMe ? "me " : "") + (r.rank === 1 ? "top-1" : "");

      const tdRank = document.createElement("td");
      tdRank.className = "rank";
      tdRank.textContent = `#${r.rank}`;

      const tdName = document.createElement("td");
      const who = document.createElement("div");
      who.className = "who-cell";
      who.appendChild(makeAvatar(r.name, r.is_online, true, r.avatar_url));
      const label = document.createElement("span");
      label.textContent = r.name + (isMe ? " (you)" : "");
      who.appendChild(label);
      tdName.appendChild(who);

      const tdSolves = document.createElement("td");
      tdSolves.textContent = String(r.solves_count);

      const tdHints = document.createElement("td");
      tdHints.style.color = "var(--dim)";
      tdHints.textContent = r.hints_cost > 0 ? `-${r.hints_cost}` : "0";

      const tdProg = document.createElement("td");
      const bar = document.createElement("div");
      bar.className = "bar";
      bar.style.marginTop = "0";
      bar.style.minWidth = "120px";
      const fill = document.createElement("i");
      const pct = r.score > 0 ? Math.max(2, Math.min(100, (r.score / maxScore) * 100)) : 0;
      bar.appendChild(fill);
      tdProg.appendChild(bar);

      const tdScore = document.createElement("td");
      tdScore.style.textAlign = "right";
      tdScore.style.fontWeight = "600";
      tdScore.textContent = `${r.score} pts`;

      tr.append(tdRank, tdName, tdSolves, tdHints, tdProg, tdScore);
      tbody.appendChild(tr);

      if (isFirstRender) {
        requestAnimationFrame(() => {
          setTimeout(() => {
            fill.style.width = `${pct.toFixed(1)}%`;
          }, 40 + idx * 35);
        });
      } else {
        fill.style.width = `${pct.toFixed(1)}%`;
      }
    });

    isFirstRender = false;
    drawChart(payload.timeline || []);
  }

  function drawChart(series) {
    if (!chartCanvas) return;
    const ctx = chartCanvas.getContext("2d");
    const rect = chartCanvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;

    const dpr = window.devicePixelRatio || 1;
    chartCanvas.width = rect.width * dpr;
    chartCanvas.height = rect.height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const w = rect.width;
    const h = rect.height;
    ctx.clearRect(0, 0, w, h);

    const padL = 52;
    const padR = 20;
    const padT = 18;
    const padB = 34;
    const plotW = Math.max(10, w - padL - padR);
    const plotH = Math.max(10, h - padT - padB);

    // Flatten timestamps and scores
    const allPts = [];
    series.forEach((s) => {
      (s.points || []).forEach((pt) => {
        allPts.push({ t: new Date(pt.t).getTime(), y: pt.y });
      });
    });

    // Draw background grid
    ctx.strokeStyle = "rgba(255,255,255,0.07)";
    ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const y = padT + (plotH * i) / 4;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(w - padR, y);
      ctx.stroke();
    }

    if (legendEl) legendEl.innerHTML = "";

    if (allPts.length === 0) {
      ctx.fillStyle = "#71717a";
      ctx.font = "13px Consolas, monospace";
      ctx.fillText("Waiting for first solve telemetry...", padL + 12, padT + plotH / 2);
      return;
    }

    let minT = Math.min(...allPts.map((p) => p.t));
    let maxT = Math.max(...allPts.map((p) => p.t));
    if (minT === maxT) {
      minT -= 60000;
      maxT += 60000;
    }

    const maxY = Math.max(100, ...allPts.map((p) => p.y));
    const minY = Math.min(0, ...allPts.map((p) => p.y));
    const rangeY = Math.max(1, maxY - minY);

    // Y-axis labels
    ctx.fillStyle = "#71717a";
    ctx.font = "11px Consolas, monospace";
    ctx.textAlign = "right";
    for (let i = 0; i <= 4; i++) {
      const val = Math.round(maxY - (rangeY * i) / 4);
      const y = padT + (plotH * i) / 4 + 4;
      ctx.fillText(String(val), padL - 8, y);
    }

    // X-axis labels
    ctx.textAlign = "center";
    const fmt = (ms) => new Date(ms).toISOString().slice(11, 16) + "Z";
    ctx.fillText(fmt(minT), padL + 18, h - 10);
    ctx.fillText(fmt((minT + maxT) / 2), padL + plotW / 2, h - 10);
    ctx.fillText(fmt(maxT), w - padR - 18, h - 10);

    // Plot each competitor line
    series.forEach((s, idx) => {
      const pts = s.points || [];
      if (pts.length === 0) return;
      const color = LINE_COLORS[idx % LINE_COLORS.length];

      ctx.strokeStyle = color;
      ctx.lineWidth = idx === 0 ? 2.6 : 1.8;
      ctx.beginPath();

      // Start at baseline zero slightly before first event
      const firstX = padL + ((new Date(pts[0].t).getTime() - minT) / (maxT - minT)) * plotW;
      const zeroY = padT + ((maxY - 0) / rangeY) * plotH;
      ctx.moveTo(padL, zeroY);
      ctx.lineTo(firstX, zeroY);

      pts.forEach((pt) => {
        const px = padL + ((new Date(pt.t).getTime() - minT) / (maxT - minT)) * plotW;
        const py = padT + ((maxY - pt.y) / rangeY) * plotH;
        ctx.lineTo(px, py);
      });
      ctx.stroke();

      // Plot points
      ctx.fillStyle = color;
      pts.forEach((pt) => {
        const px = padL + ((new Date(pt.t).getTime() - minT) / (maxT - minT)) * plotW;
        const py = padT + ((maxY - pt.y) / rangeY) * plotH;
        ctx.beginPath();
        ctx.arc(px, py, 3, 0, Math.PI * 2);
        ctx.fill();
      });

      if (legendEl) {
        const item = document.createElement("div");
        item.className = "legend-item";
        const sw = document.createElement("span");
        sw.className = "legend-swatch";
        sw.style.background = color;
        const lbl = document.createElement("span");
        lbl.textContent = `#${s.rank} ${s.name}`;
        item.append(sw, lbl);
        legendEl.appendChild(item);
      }
    });
  }

  const sig = BH.getPageSignal ? BH.getPageSignal() : undefined;
  renderBoard(latestData);
  window.addEventListener("resize", () => drawChart(latestData.timeline || []), { signal: sig });

  /* Live SSE Stream with automatic polling fallback */
  let pollTimer = null;
  let es = null;

  if (BH.onCleanup) {
    BH.onCleanup(() => {
      if (es) es.close();
      if (pollTimer) clearInterval(pollTimer);
    });
  }

  function startFallbackPolling() {
    if (pollTimer) return;
    if (statusEl) statusEl.textContent = "LIVE POLLING // ACTIVE";
    pollTimer = setInterval(async () => {
      try {
        const fresh = await BH.apiFetch("/api/scoreboard", { method: "GET" });
        renderBoard(fresh);
      } catch (err) {
        if (err && err.message && err.message.includes("Authentication")) {
          clearInterval(pollTimer);
        }
      }
    }, 8000);
  }

  if (window.EventSource) {
    es = new EventSource("/api/scoreboard/stream");
    es.onopen = () => {
      if (statusEl) statusEl.textContent = "LIVE STREAM // CONNECTED";
    };
    es.addEventListener("update", (ev) => {
      try {
        const data = JSON.parse(ev.data);
        renderBoard(data);
      } catch {
        // Ignore malformed frame
      }
    });
    es.onerror = () => {
      es.close();
      startFallbackPolling();
    };
  } else {
    startFallbackPolling();
  }
})(window.BH);
