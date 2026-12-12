/**
 * BlackHatters // Admin Command Center Controller
 * Live FastAPI + CSRF-protected admin UI with in-place state synchronization.
 */
(function () {
  "use strict";

  const root = document.getElementById("admin-root");
  if (!root) return;

  const $ = (id) => document.getElementById(id);
  const E = (s) =>
    String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
    }[c]));

  function getCookie(name) {
    const parts = document.cookie ? document.cookie.split("; ") : [];
    for (const part of parts) {
      const idx = part.indexOf("=");
      if (idx === -1) continue;
      if (decodeURIComponent(part.slice(0, idx)) === name) {
        return decodeURIComponent(part.slice(idx + 1));
      }
    }
    return "";
  }

  function getCsrfToken() {
    const meta = document.querySelector('meta[name="csrf-token"]');
    return getCookie("bh_csrf") || (meta ? meta.getAttribute("content") : "") || "";
  }

  async function apiFetch(url, opts = {}) {
    const method = (opts.method || "GET").toUpperCase();
    const headers = Object.assign({}, opts.headers || {});
    if (method !== "GET" && method !== "HEAD") {
      headers["X-CSRF-Token"] = getCsrfToken();
    }
    if (opts.body && !(opts.body instanceof FormData) && !headers["Content-Type"]) {
      headers["Content-Type"] = "application/json";
    }
    const resp = await fetch(url, {
      credentials: "same-origin",
      ...opts,
      method,
      headers,
    });
    const ct = resp.headers.get("content-type") || "";
    const data = ct.includes("application/json") ? await resp.json().catch(() => ({})) : await resp.text();
    if (!resp.ok) {
      const msg =
        (data && typeof data === "object" && (data.detail || data.message)) ||
        (typeof data === "string" && data) ||
        `HTTP ${resp.status}`;
      throw new Error(typeof msg === "string" ? msg : JSON.stringify(msg));
    }
    return data;
  }

  function loadBootstrap() {
    const el = $("admin-bootstrap");
    if (!el) return {};
    try {
      return JSON.parse(el.textContent || "{}");
    } catch {
      return {};
    }
  }

  let initialTab = "ov";
  try {
    const saved = sessionStorage.getItem("bh_admin_ui_tab");
    if (saved) initialTab = saved;
  } catch {
    // Ignore storage errors
  }

  const D = loadBootstrap();
  const S = {
    tab: initialTab,
    sel: {},
    usel: {},
    f: { ch: "", chc: "all", chs: "all", us: "", sl: "", slr: "all" },
    au: [{ w: new Date().toTimeString().slice(0, 5), a: "Opened the admin command center" }],
    lastBk: "Ready",
    data: D,
  };

  function toast(msg, isErr) {
    const t = $("ts");
    if (!t) return;
    t.innerHTML = `<div class="toast${isErr ? " err" : ""}">${E(msg)}</div>`;
    clearTimeout(toast.k);
    toast.k = setTimeout(() => {
      t.innerHTML = "";
    }, 2800);
  }

  function addLog(action) {
    S.au.unshift({ w: new Date().toTimeString().slice(0, 5), a: action });
    if (S.au.length > 80) S.au.length = 80;
  }

  async function refreshState() {
    const fresh = await apiFetch("/api/admin/state", { method: "GET" });
    S.data = fresh;
    render();
  }

  function badge(text, cls) {
    return `<span class="tg ${cls || ""}">${E(text)}</span>`;
  }

  function fld(label, html) {
    return `<div><label>${E(label)}</label>${html}</div>`;
  }

  function inp(name, val, ph, type) {
    return `<input type="${type || "text"}" name="${name}" value="${E(val == null ? "" : val)}" placeholder="${E(ph || "")}">`;
  }

  function byId(arr, id) {
    return (arr || []).find((x) => String(x.id) === String(id));
  }

  function toLocalInputVal(dateObj) {
    const p = (n) => String(n).padStart(2, "0");
    return `${dateObj.getFullYear()}-${p(dateObj.getMonth() + 1)}-${p(dateObj.getDate())}T${p(dateObj.getHours())}:${p(dateObj.getMinutes())}`;
  }

  const TT = {
    ov: ["Overview", "What needs your attention right now across challenges, users, and platform operations."],
    ch: ["Challenges & hints", "Create, edit, hide, bulk import, and delete challenges. Manage attachments and hints."],
    sc: ["Submitted challenges", "Test flags and approve or reject community-submitted challenges."],
    ev: ["Upcoming events", "Manage hosted and external CTF events displayed on the Alerts page."],
    us: ["Users & teams", "Verify accounts, manage roles, reset passwords, extend expiry dates, suspend users, and review appeals."],
    sl: ["Submissions log", "Last 150 flag submissions across the arena, newest first."],
    al: ["Alerts & notifications", "Broadcast high-priority alerts or announcements and review sent messages."],
    ct: ["CTF control & AI", "Start or end the competition, set rules, configure Kali enforcement, and tune the AI hint assistant."],
    au: ["Audit log", "LOGIN ACTIVITY AUDIT (last 150 sign-ins), security threats, and admin session actions."],
  };

  function hd(tab, extra) {
    const meta = TT[tab] || ["Admin", ""];
    return `<div class="hd"><div><h1>${E(meta[0])}</h1><p>${E(meta[1])}</p></div><div class="row">${extra || ""}</div></div>`;
  }

  function nav() {
    const d = S.data || {};
    const st = d.stats || {};
    const ctf = d.ctf || {};
    const attention = (st.us_pending || 0) + (st.appeals_pending || 0) + (st.threats_open || 0);
    const NAV = [
      ["Overview", [["ov", "Overview", null]]],
      [
        "Content",
        [
          ["ch", "Challenges & hints", st.ch_total || 0],
          ["sc", "Submitted challenges", st.sc_pending || 0, st.sc_pending > 0],
          ["ev", "Upcoming events", (d.ev || []).length],
        ],
      ],
      [
        "People & activity",
        [
          ["us", "Users & teams", st.us_total || 0, (st.us_pending || 0) + (st.appeals_pending || 0) > 0],
          ["sl", "Submissions log", null],
          ["al", "Alerts & notifications", (d.al || []).length],
        ],
      ],
      [
        "System",
        [
          ["ct", "CTF control & AI", null],
          ["au", "Audit log", st.threats_open || null, (st.threats_open || 0) > 0],
        ],
      ],
    ];

    $("nv").innerHTML = NAV.map(
      (g) =>
        `<h6>${E(g[0])}</h6>` +
        g[1]
          .map((item) => {
            const [key, label, count, isAlert] = item;
            const em =
              count !== null && count !== undefined
                ? `<em class="${isAlert ? "bad" : ""}">${E(count)}</em>`
                : "";
            return `<button type="button" data-t="${key}" class="${S.tab === key ? "on" : ""}">${E(label)}${em}</button>`;
          })
          .join("")
    ).join("");

    const cs = $("cs");
    if (cs) {
      const stateLabel = ctf.state === "live" ? "live" : ctf.state === "ended" ? "ended" : "not started";
      cs.textContent = `CTF: ${stateLabel}${ctf.pause ? " · submissions paused" : ""}${ctf.freeze ? " · frozen" : ""}`;
      cs.className = "pill" + (ctf.pause || ctf.freeze || ctf.state === "ended" ? " warn" : ctf.state === "live" ? " on" : "");
    }
    const adminName = $("admin-name");
    if (adminName && d.admin?.username) adminName.textContent = d.admin.username;
    if (attention > 0 && S.tab === "ov") {
      // Badge attention subtly via count above
    }
  }

  function closeModal() {
    const md = $("md");
    if (md) md.innerHTML = "";
  }

  function modal(title, bodyHtml, okLabel, onSubmit, danger, hideFooter) {
    const footer = hideFooter
      ? '<div class="acts"><button type="button" class="b" id="mc">Close</button></div>'
      : `<div class="acts"><button type="button" class="b" id="mc">Cancel</button><button type="submit" class="b ${danger ? "d" : "p"}" id="mok">${E(okLabel)}</button></div>`;
    $("md").innerHTML = `<div class="ov" id="mov"><form class="md" id="mf"><h3>${E(title)}</h3>${bodyHtml}${footer}</form></div>`;
    $("mc").onclick = closeModal;
    $("mov").addEventListener("click", (e) => {
      if (e.target === $("mov")) closeModal();
    });
    $("mf").onsubmit = async (e) => {
      e.preventDefault();
      if (!onSubmit) {
        closeModal();
        return;
      }
      const btn = $("mok");
      if (btn) btn.disabled = true;
      try {
        const res = await onSubmit(new FormData(e.currentTarget), e.currentTarget);
        if (res !== false) closeModal();
      } catch (err) {
        toast(err.message || "Request failed", true);
      } finally {
        if (btn) btn.disabled = false;
      }
    };
  }

  function confirm2(title, msgHtml, okLabel, onConfirm) {
    modal(
      title,
      `<p style="color:var(--mute);line-height:1.6;margin:0">${msgHtml}</p>`,
      okLabel,
      async () => {
        await onConfirm();
      },
      true
    );
  }

  /* ------------------------------------------------------------------------
     Views
     ------------------------------------------------------------------------ */
  const V = {};

  V.ov = function () {
    const d = S.data;
    const st = d.stats || {};
    const ctf = d.ctf || {};
    return (
      hd(
        "ov",
        `<button type="button" class="b p" data-a="qa-start">${ctf.state === "live" ? "CTF is live" : "Start CTF now"}</button>` +
          `<button type="button" class="b" data-a="qa-pause">${ctf.pause ? "Resume submissions" : "Pause submissions"}</button>` +
          `<button type="button" class="b" data-t="al">Send broadcast</button>`
      ) +
      `<div class="grid4">` +
      `<div class="card st"><b>${st.ch_total || 0}</b><span>Challenges (${st.ch_hidden || 0} hidden)</span></div>` +
      `<div class="card st"><b>${st.us_total || 0}</b><span>Registered users</span></div>` +
      `<div class="card st"><b>${st.us_pending || 0}</b><span>Pending verifications</span></div>` +
      `<div class="card st"><b>${st.sl_wrong || 0}</b><span>Wrong flags in recent log</span></div>` +
      `</div>` +
      `<div class="two">` +
      `<div class="card"><h3>Needs attention</h3>` +
      `<div class="li">${badge("Users", st.us_pending ? "crit" : "ok")} ${st.us_pending || 0} account(s) awaiting verification<span class="t"><button type="button" class="b s" data-t="us">Open</button></span></div>` +
      `<div class="li">${badge("Appeals", st.appeals_pending ? "warn" : "ok")} ${st.appeals_pending || 0} suspension appeal(s) open<span class="t"><button type="button" class="b s" data-t="us">Open</button></span></div>` +
      `<div class="li">${badge("Review", st.sc_pending ? "warn" : "ok")} ${st.sc_pending || 0} submitted challenge(s) waiting<span class="t"><button type="button" class="b s" data-t="sc">Open</button></span></div>` +
      `<div class="li">${badge("Hidden", st.ch_hidden ? "warn" : "info")} ${st.ch_hidden || 0} challenge(s) currently hidden<span class="t"><button type="button" class="b s" data-t="ch">Open</button></span></div>` +
      `<div class="li">${badge("Threats", st.threats_open ? "crit" : "ok")} ${st.threats_open || 0} unresolved threat event(s)<span class="t"><button type="button" class="b s" data-t="au">Open</button></span></div>` +
      `</div>` +
      `<div class="card"><h3>System status</h3>` +
      `<div class="li">App server<span class="t">${badge("Running", "ok")}</span></div>` +
      `<div class="li">Database<span class="t">${badge("Connected", "ok")}</span></div>` +
      `<div class="li">Kali enforcement<span class="t">${badge(ctf.kali ? "Required" : "Off", ctf.kali ? "info" : "warn")}</span></div>` +
      `<div class="li">Scoreboard<span class="t"><a class="b s" href="/admin/export/scoreboard.csv" download>Export CSV</a></span></div>` +
      `<div class="li">JSON snapshot<span class="t"><span id="bk">${E(S.lastBk)}</span> <a class="b s" href="/admin/export/backup.json" data-a="bk" download>Back up now</a></span></div>` +
      `</div>` +
      `</div>` +
      `<div class="card" style="margin-top:16px"><h3>Recent activity</h3>` +
      ((d.sl || []).length
        ? d.sl
            .slice(0, 8)
            .map(
              (x) =>
                `<div class="li">${E(x.u)} · ${E(x.c)} ${badge(x.r ? "Correct" : "Wrong", x.r ? "ok" : "crit")}<span class="t">${E(x.t.slice(5, 16))}</span></div>`
            )
            .join("")
        : '<div class="empty" style="padding:20px">No flag submissions recorded yet.</div>') +
      `</div>`
    );
  };

  function chRows() {
    const f = S.f;
    const all = S.data.ch || [];
    const L = all.filter((c) => {
      const q = (f.ch || "").trim().toLowerCase();
      const matchText = !q || `${c.t} ${c.c}`.toLowerCase().includes(q);
      const matchCat = f.chc === "all" || c.c.toLowerCase() === f.chc.toLowerCase();
      const matchSt = f.chs === "all" || (f.chs === "hid" ? c.hid : !c.hid);
      return matchText && matchCat && matchSt;
    });
    const selIds = Object.keys(S.sel).filter((k) => S.sel[k]);
    return (
      (selIds.length
        ? `<div class="bulk">${selIds.length} selected<span style="flex:1"></span>` +
          `<button type="button" class="b s" data-a="bexp">Change Expiry</button>` +
          `<button type="button" class="b s" data-a="bhide">Hide</button>` +
          `<button type="button" class="b s" data-a="bshow">Unhide</button>` +
          `<button type="button" class="b s d" data-a="bdel">Delete</button></div>`
        : "") +
      `<div class="tw"><table><thead><tr>` +
      `<th><input type="checkbox" id="ch-all-cb" style="width:auto;" ${L.length && L.every((c) => S.sel[c.id]) ? "checked" : ""}></th>` +
      `<th>ID</th><th>Title</th><th>Category</th><th>Points</th><th>Matching</th><th>Expires</th><th>Status</th><th>Hints and files</th><th></th></tr></thead><tbody>` +
      (L.length
        ? L.map(
            (c) =>
              `<tr>` +
              `<td><input type="checkbox" data-s="${c.id}" style="width:auto;" ${S.sel[c.id] ? "checked" : ""}></td>` +
              `<td class="m">#${c.id}</td>` +
              `<td><b>${E(c.t)}</b>${c.dyn ? ' <span class="tg info">DYN</span>' : ""}</td>` +
              `<td>${E(c.c)}</td>` +
              `<td class="n">${c.p}</td>` +
              `<td class="m">${E(c.m)}</td>` +
              `<td class="m">${c.is_exp ? `<span style="color:var(--crit);">${E(c.ex)} (Exp)</span>` : E(c.ex)}</td>` +
              `<td>${c.hid ? badge("Hidden", "crit") : badge("Visible", "ok")}</td>` +
              `<td>` +
              (c.h || []).map((h) => `<span class="ch">Hint · ${h.cost} pts</span>`).join("") +
              (c.f || []).map((fItem) => `<span class="ch">${E(fItem.name)}</span>`).join("") +
              (!c.h?.length && !c.f?.length ? '<span class="m">None</span>' : "") +
              `</td>` +
              `<td class="ac">` +
              `<button type="button" class="b s" data-a="ced" data-i="${c.id}">Edit</button>` +
              `<button type="button" class="b s" data-a="cfiles" data-i="${c.id}">Files &amp; Hints</button>` +
              `<button type="button" class="b s" data-a="ctg" data-i="${c.id}">${c.hid ? "Unhide" : "Hide"}</button>` +
              `<button type="button" class="b s d" data-a="cdel" data-i="${c.id}">Delete</button>` +
              `</td></tr>`
          ).join("")
        : '<tr><td colspan="10" class="empty">No challenges match your filters.</td></tr>') +
      `</tbody></table></div><div class="ft"><span>Showing ${L.length} of ${all.length}</span><span>Tip: Use Files &amp; Hints to attach challenge artifacts or delete/add hints.</span></div>`
    );
  }

  V.ch = function () {
    const baseCats = ["Web", "Crypto", "Forensics", "Pwn", "Reverse", "Misc", "Network", "OSINT", "Linux"];
    const dynamicCats = (S.data.ch || []).map((c) => c.c).filter(Boolean);
    const cats = Array.from(new Set(["all", ...baseCats, ...dynamicCats]));
    return (
      hd(
        "ch",
        `<button type="button" class="b" data-a="cimp">Bulk import JSON/CSV</button>` +
          `<button type="button" class="b p" data-a="cnew">New challenge</button>`
      ) +
      `<div class="tool">` +
      `<input type="text" id="fq" placeholder="Search title or category" value="${E(S.f.ch)}">` +
      `<select id="fc">${cats
        .map((c) => `<option value="${E(c)}"${S.f.chc === c ? " selected" : ""}>${c === "all" ? "All categories" : E(c)}</option>`)
        .join("")}</select>` +
      `<select id="fs">` +
      `<option value="all"${S.f.chs === "all" ? " selected" : ""}>All status</option>` +
      `<option value="vis"${S.f.chs === "vis" ? " selected" : ""}>Visible</option>` +
      `<option value="hid"${S.f.chs === "hid" ? " selected" : ""}>Hidden</option>` +
      `</select></div><div id="tbl">${chRows()}</div>`
    );
  };

  V.sc = function () {
    const pend = S.data.sc_pending || [];
    const rev = S.data.sc_reviewed || [];
    const renderSub = (s, isPend) =>
      `<div class="sub-card">` +
      `<div class="row" style="justify-content:space-between;margin-bottom:8px;">` +
      `<div><b>${E(s.title)}</b> · ${badge(s.category, "info")} · <span style="color:var(--ok);font-family:var(--mono);">${s.points} pts</span> · ${badge(s.mode, "warn")}</div>` +
      `<div class="m">By ${E(s.author)} · ${E(s.created_at)}</div>` +
      `</div>` +
      `<p style="color:var(--mute);margin:8px 0;white-space:pre-wrap;">${E(s.description)}</p>` +
      (s.connection_info ? `<div class="m" style="margin-bottom:8px;">Target / Connection: ${E(s.connection_info)}</div>` : "") +
      `<div class="m" style="margin-bottom:10px;">Flag (${E(s.flag_type)}): <span style="color:var(--text);">${E(s.flag)}</span></div>` +
      (s.files?.length
        ? `<div class="row" style="margin-bottom:10px;">${s.files
            .map((f) => `<a class="b s" href="/api/admin/challenge-submissions/${s.id}/files/${f.id}/download" download>Download ${E(f.name)} (${Math.max(1, Math.round(f.size / 1024))} KB)</a>`)
            .join("")}</div>`
        : "") +
      (s.hints?.length
        ? `<div style="margin-bottom:10px;">${s.hints.map((h) => `<span class="ch">Hint (${h.cost} pts): ${E(h.content)}</span>`).join("")}</div>`
        : "") +
      (isPend
        ? `<div class="row" style="margin-top:10px;">` +
          `<input type="text" id="tf-in-${s.id}" placeholder="Test flag against submission..." style="max-width:260px;">` +
          `<button type="button" class="b s" data-a="sctest" data-i="${s.id}">Test Flag</button>` +
          `<span id="tf-res-${s.id}" class="m"></span>` +
          `<span style="flex:1"></span>` +
          `<button type="button" class="b s ok" data-a="scapp" data-i="${s.id}">Approve &amp; Publish</button>` +
          `<button type="button" class="b s d" data-a="screj" data-i="${s.id}">Reject</button>` +
          `</div>`
        : `<div class="m">Status: ${badge(s.status.toUpperCase(), s.status === "approved" ? "ok" : "crit")} ${s.admin_feedback ? `— ${E(s.admin_feedback)}` : ""}</div>`) +
      `</div>`;

    return (
      hd("sc") +
      `<div class="card" style="margin-bottom:16px"><h3>Pending Review <small>${pend.length}</small></h3>` +
      (pend.length ? pend.map((s) => renderSub(s, true)).join("") : '<div class="empty" style="padding:24px;">No challenges are waiting for review.</div>') +
      `</div>` +
      (rev.length
        ? `<div class="card"><h3>Reviewed History <small>${rev.length}</small></h3>${rev.map((s) => renderSub(s, false)).join("")}</div>`
        : "")
    );
  };

  V.ev = function () {
    const evs = S.data.ev || [];
    return (
      hd("ev", '<button type="button" class="b p" data-a="enew">New event</button>') +
      `<div class="tw"><table><thead><tr><th>Event</th><th>Type</th><th>Date line</th><th>Fee / Min</th><th>Spots</th><th>Team / Members</th><th></th></tr></thead><tbody>` +
      (evs.length
        ? evs
            .map((e) => {
              const feeTxt = e.fee > 0 ? `Rs. ${e.fee}/=` : "Free";
              const minTxt = e.minp > 0 ? ` · Min ${e.minp}` : "";
              return (
                `<tr><td><b>${E(e.t)}</b></td>` +
                `<td>${e.type === "own" ? badge("Our CTF", "ok") : badge("Other campus", "info")}</td>` +
                `<td class="m">${E(e.d)}</td>` +
                `<td class="m">${E(feeTxt)}${E(minTxt)}</td>` +
                `<td class="n">${e.s} / ${e.cap}</td>` +
                `<td class="m">${(e.slots || []).length ? E(e.slots.join(", ")) : "Open"}</td>` +
                `<td class="ac">` +
                `<button type="button" class="b s" data-a="evregs" data-i="${e.id}">Regs (${e.reg_count || 0})</button>` +
                `<button type="button" class="b s" data-a="eed" data-i="${e.id}">Edit</button>` +
                `<button type="button" class="b s d" data-a="edel" data-i="${e.id}">Delete</button>` +
                `</td></tr>`
              );
            })
            .join("")
        : '<tr><td colspan="7" class="empty">No upcoming events configured.</td></tr>') +
      `</tbody></table></div>`
    );
  };

  function usRows() {
    const q = (S.f.us || "").trim().toLowerCase();
    const all = S.data.us || [];
    const L = all.filter((u) => !q || `${u.n} ${u.e} ${u.tm}`.toLowerCase().includes(q));
    return (
      `<div class="tw"><table><thead><tr>` +
      `<th><input type="checkbox" id="us-all-cb" style="width:auto;" ${L.length && L.every((u) => S.usel[u.id]) ? "checked" : ""}></th>` +
      `<th>ID</th><th>Callsign</th><th>Email</th><th>Role</th><th>Last login and IP</th><th>Status</th><th></th></tr></thead><tbody>` +
      (L.length
        ? L.map(
            (u) =>
              `<tr>` +
              `<td><input type="checkbox" class="ext-user-cb" data-us="${u.id}" style="width:auto;" ${S.usel[u.id] ? "checked" : ""}></td>` +
              `<td class="m">#${u.id}</td>` +
              `<td><b>${E(u.n)}</b>${u.tm ? ` <span class="ch">${E(u.tm)}</span>` : ""}</td>` +
              `<td class="m">${E(u.e)}</td>` +
              `<td>${u.r === "admin" ? badge("Admin", "warn") : badge("User", "ok")}</td>` +
              `<td class="m">${E(u.ll)}</td>` +
              `<td>` +
              (u.sus ? badge("Suspended", "crit") : u.v ? badge("Verified", "ok") : badge("Unverified", "warn")) +
              (u.ext ? ` ${badge(`+${u.ext} ext`, "info")}` : "") +
              (u.grace ? ` ${badge("5d grace", "info")}` : "") +
              (u.pw_reset ? ` ${badge("PW Reset", "warn")}` : "") +
              `</td>` +
              `<td class="ac">` +
              `<button type="button" class="b s" data-a="uv" data-i="${u.id}">${u.v ? "Unverify" : "Verify"}</button>` +
              `<button type="button" class="b s" data-a="ur" data-i="${u.id}">${u.r === "admin" ? "Demote" : "Make admin"}</button>` +
              `<button type="button" class="b s" data-a="upw" data-i="${u.id}">Reset PW</button>` +
              `<button type="button" class="b s ${u.sus ? "ok" : "d"}" data-a="us" data-i="${u.id}">${u.sus ? "Unsuspend" : "Suspend"}</button>` +
              `<button type="button" class="b s d" data-a="udel" data-i="${u.id}">Delete</button>` +
              `</td></tr>`
          ).join("")
        : '<tr><td colspan="8" class="empty">No users found.</td></tr>') +
      `</tbody></table></div><div class="ft"><span>Showing ${L.length} of ${all.length}</span><span>Select checkboxes to add or reset challenge expiry days.</span></div>`
    );
  }

  V.us = function () {
    const pend = S.data.pending_users || [];
    const appeals = S.data.appeals || [];
    const teams = S.data.teams || [];

    const pendCard =
      `<div class="card" style="margin-bottom:16px"><h3>Pending account verifications <small>${pend.length}</small></h3>` +
      (pend.length
        ? pend
            .map(
              (u) =>
                `<div class="li"><b>${E(u.n)}</b> <span class="m">${E(u.e)} · registered ${E(u.created)}</span>` +
                `<span class="t"><button type="button" class="b s ok" data-a="uv" data-i="${u.id}">Verify (+5d grace)</button> ` +
                `<button type="button" class="b s d" data-a="udel" data-i="${u.id}">Reject &amp; Delete</button></span></div>`
            )
            .join("")
        : '<span style="color:var(--mute);font-size:14px">No registrations awaiting verification.</span>') +
      `</div>`;

    const appealCard = appeals.length
      ? `<div class="card" style="margin-bottom:16px;border-color:#5a2028;"><h3>Pending suspension appeals <small>${appeals.length}</small></h3>` +
        appeals
          .map(
            (ap) =>
              `<div class="li"><div><b>${E(ap.username)}</b> <span class="m">(${E(ap.created_at)})</span><div style="color:var(--mute);font-size:13px;margin-top:4px;">${E(ap.message)}</div></div>` +
              `<span class="t"><button type="button" class="b s ok" data-a="apapp" data-i="${ap.id}">Approve &amp; Unsuspend</button> ` +
              `<button type="button" class="b s d" data-a="apdis" data-i="${ap.id}">Dismiss</button></span></div>`
          )
          .join("") +
        `</div>`
      : "";

    const teamCard =
      `<div class="card" style="margin-top:16px"><h3>Teams <small>${teams.length}</small></h3>` +
      (teams.length
        ? `<div class="tw" style="border:0"><table><thead><tr><th>ID</th><th>Team Name</th><th>Members</th><th>Status</th><th></th></tr></thead><tbody>` +
          teams
            .map(
              (t) =>
                `<tr><td class="m">#${t.id}</td><td><b>${E(t.name)}</b></td><td class="n">${t.members_count}</td>` +
                `<td>${t.is_banned ? badge("Banned", "crit") : badge("Active", "ok")}</td>` +
                `<td class="ac"><button type="button" class="b s ${t.is_banned ? "ok" : "d"}" data-a="tban" data-i="${t.id}">${t.is_banned ? "Unban Team" : "Ban Team"}</button></td></tr>`
            )
            .join("") +
          `</tbody></table></div>`
        : '<span style="color:var(--mute);font-size:14px">No teams created yet.</span>') +
      `</div>`;

    return (
      hd("us") +
      pendCard +
      appealCard +
      `<div class="tool">` +
      `<input type="text" id="uq" placeholder="Filter by callsign or email" value="${E(S.f.us)}">` +
      `<span style="flex:1"></span>` +
      `<input type="number" id="dy" value="5" min="1" max="365" style="width:82px" title="Days to extend expired challenges">` +
      `<button type="button" class="b" data-a="days">+ Days to expired</button>` +
      `<button type="button" class="b d" data-a="rdays">Reset days</button>` +
      `</div><div id="tbl">${usRows()}</div>` +
      teamCard
    );
  };

  function slRows() {
    const q = (S.f.sl || "").trim().toLowerCase();
    const all = S.data.sl || [];
    const L = all.filter((x) => {
      const matchText = !q || `${x.u} ${x.c} ${x.f} ${x.ip}`.toLowerCase().includes(q);
      const matchRes = S.f.slr === "all" || (S.f.slr === "ok" ? x.r : !x.r);
      return matchText && matchRes;
    });
    return (
      `<div class="tw"><table><thead><tr><th>Time (UTC)</th><th>User</th><th>Challenge</th><th>Submitted flag</th><th>Result</th><th>IP</th></tr></thead><tbody>` +
      (L.length
        ? L.map(
            (x) =>
              `<tr><td class="m">${E(x.t)}</td><td>${E(x.u)}</td><td>${E(x.c)}</td>` +
              `<td class="m">${E(x.f)}</td><td>${badge(x.r ? "Correct" : "Wrong", x.r ? "ok" : "crit")}</td><td class="m">${E(x.ip)}</td></tr>`
          ).join("")
        : '<tr><td colspan="6" class="empty">No submissions match.</td></tr>') +
      `</tbody></table></div><div class="ft"><span>Showing ${L.length} of ${all.length}</span></div>`
    );
  }

  V.sl = function () {
    return (
      hd(
        "sl",
        `<a class="b" href="/admin/export/submissions.csv" download>Export Submissions CSV</a>` +
          `<a class="b" href="/admin/export/scoreboard.csv" download>Export Scoreboard CSV</a>`
      ) +
      `<div class="tool">` +
      `<input type="text" id="sq" placeholder="Filter by user, challenge, flag or IP" value="${E(S.f.sl)}">` +
      `<select id="sr">` +
      `<option value="all"${S.f.slr === "all" ? " selected" : ""}>All results</option>` +
      `<option value="ok"${S.f.slr === "ok" ? " selected" : ""}>Correct</option>` +
      `<option value="bad"${S.f.slr === "bad" ? " selected" : ""}>Wrong</option>` +
      `</select></div><div id="tbl">${slRows()}</div>`
    );
  };

  V.al = function () {
    const users = S.data.us || [];
    const als = S.data.al || [];
    return (
      hd("al") +
      `<div class="two">` +
      `<div class="card"><h3>New broadcast</h3><div class="fl">` +
      `<div class="fl c2">` +
      fld("Channel", '<select id="bc"><option value="alert">Alert (high priority)</option><option value="notification">Notification</option></select>') +
      fld("Severity", '<select id="bs"><option value="red">Red (critical)</option><option value="green">Green (notice)</option><option value="white">White (info)</option></select>') +
      `</div>` +
      fld("Send to", `<select id="bt"><option value="">All operators (broadcast)</option>${users.map((u) => `<option value="${u.id}">${E(u.n)} (${E(u.r)})</option>`).join("")}</select>`) +
      fld("Title", '<input type="text" id="bh" maxlength="150" placeholder="e.g. New web challenge unlocked">') +
      fld("Message", '<textarea id="bm" maxlength="2000" placeholder="Details for students"></textarea>') +
      `<div><label>Preview</label><div class="prev" id="pv"><b>Title</b><span>Message</span></div></div>` +
      `<div><button type="button" class="b p" data-a="send">Send broadcast</button></div>` +
      `</div></div>` +
      `<div class="card"><h3>Sent <small>${als.length}</small></h3>` +
      (als.length
        ? als
            .map((a) => {
              const sevCls = a.sev === "red" ? "crit" : a.sev === "green" ? "ok" : "info";
              return `<div class="li">${badge(a.ty === "alert" ? "Alert" : "Notice", sevCls)} <div><div>${E(a.t)}</div><div class="m">${E(a.to)}</div></div><span class="t">${E(a.w)} <button type="button" class="b s d" data-a="adel" data-i="${a.id}">Del</button></span></div>`;
            })
            .join("")
        : '<div class="empty" style="padding:20px">No notifications sent yet.</div>') +
      `</div></div>`
    );
  };

  V.ct = function () {
    const c = S.data.ctf || {};
    return (
      hd("ct") +
      `<div class="card" style="margin-bottom:16px"><h3>Competition state ${badge(c.state === "live" ? "Live" : c.state === "ended" ? "Ended" : "Not started", c.state === "live" ? "ok" : "warn")}</h3>` +
      `<div class="row"><button type="button" class="b p" data-a="start">Start CTF now</button><button type="button" class="b d" data-a="end">End CTF now</button><button type="button" class="b" data-a="clr">Clear timers</button></div></div>` +
      `<div class="two">` +
      `<div class="card"><h3>Settings</h3><div class="fl">` +
      fld("Platform title", `<input type="text" id="pt" value="${E(c.title)}">`) +
      fld("Competition mode", `<select id="pm"><option value="users"${c.mode === "users" ? " selected" : ""}>Individual Users</option><option value="teams"${c.mode === "teams" ? " selected" : ""}>Teams</option></select>`) +
      `<div class="fl c2">` +
      fld("Start time (UTC ISO, optional)", `<input type="text" id="ps" value="${E(c.start)}" placeholder="2026-11-29T10:00:00">`) +
      fld("End time (UTC ISO, optional)", `<input type="text" id="pe" value="${E(c.end)}" placeholder="2026-11-29T18:00:00">`) +
      `</div><div>` +
      `<div class="sw"><div><b>Pause CTF submissions</b><span>Players can still view challenges.</span></div><input type="checkbox" id="pp"${c.pause ? " checked" : ""}></div>` +
      `<div class="sw"><div><b>Freeze public scoreboard</b><span>Rankings stop updating for players.</span></div><input type="checkbox" id="pf"${c.freeze ? " checked" : ""}></div>` +
      `<div class="sw"><div><b>Require Kali Linux browser</b><span>Lock challenges unless accessed from Kali/Linux.</span></div><input type="checkbox" id="pk"${c.kali ? " checked" : ""}></div>` +
      `</div></div></div>` +
      `<div class="card"><h3>Anthropic AI hint assistant</h3>` +
      `<div class="sw" style="padding-top:0"><div><b>Enable globally</b><span>Lets players ask for AI hints.</span></div><input type="checkbox" id="pa"${c.ai ? " checked" : ""}></div>` +
      `<div class="fl c2" style="margin-top:14px">` +
      fld("Hints per user / challenge", `<input type="number" id="pl" min="1" max="100" value="${E(c.limit || 5)}">`) +
      fld("Point cost per hint", `<input type="number" id="pc" min="0" max="1000" value="${E(c.aicost || 0)}">`) +
      `</div></div></div>` +
      `<div class="card" style="margin-top:16px"><h3>Official rules and guidelines <small>shown on the Threats page</small></h3>` +
      `<textarea id="pr" style="min-height:160px">${E(c.rules)}</textarea></div>` +
      `<div style="margin-top:16px"><button type="button" class="b p" data-a="savect">Save settings</button></div>`
    );
  };

  V.au = function () {
    const threats = S.data.threats || [];
    const logins = S.data.logins || [];
    return (
      hd("au") +
      `<div class="card" style="margin-bottom:16px"><h3>Security threats <small>${threats.length}</small></h3>` +
      (threats.length
        ? `<div class="tw" style="border:0"><table><thead><tr><th>Time</th><th>Type</th><th>User</th><th>Details</th><th>IP</th><th>Status</th><th></th></tr></thead><tbody>` +
          threats
            .map(
              (th) =>
                `<tr><td class="m">${E(th.w)}</td><td>${badge(th.type, th.sev === "red" ? "crit" : "info")}</td>` +
                `<td>${E(th.u)}</td><td class="m">${E(th.details)}</td><td class="m">${E(th.ip)}</td>` +
                `<td>${th.resolved ? badge("Resolved", "ok") : badge("Open", "crit")}</td>` +
                `<td class="ac">` +
                (!th.resolved ? `<button type="button" class="b s ok" data-a="thres" data-i="${th.id}">Resolve</button>` : "") +
                `<button type="button" class="b s d" data-a="thdel" data-i="${th.id}">Delete</button></td></tr>`
            )
            .join("") +
          `</tbody></table></div>`
        : '<span style="color:var(--mute);font-size:14px">No threat events logged.</span>') +
      `</div>` +
      `<div class="card" style="margin-bottom:16px"><h3>LOGIN ACTIVITY AUDIT <small>LAST 150</small></h3>` +
      (logins.length
        ? `<div class="tw" style="border:0"><table><thead><tr><th>Time (UTC)</th><th>Identifier</th><th>Status</th><th>IP</th><th>User Agent</th></tr></thead><tbody>` +
          logins
            .map(
              (lg) =>
                `<tr><td class="m">${E(lg.w)}</td><td><b>${E(lg.u)}</b></td>` +
                `<td>${lg.ok ? badge("OK", "ok") : badge("FAIL", "crit")}</td>` +
                `<td class="m">${E(lg.ip)}</td><td class="m">${E(lg.ua)}</td></tr>`
            )
            .join("") +
          `</tbody></table></div>`
        : '<span style="color:var(--mute);font-size:14px">No login records yet.</span>') +
      `</div>` +
      `<div class="card"><h3>Admin session activity</h3>` +
      S.au.map((a) => `<div class="li">${E(a.a)}<span class="t">${E(a.w)}</span></div>`).join("") +
      `</div>`
    );
  };

  function prev() {
    const p = $("pv");
    if (!p) return;
    const s = $("bs")?.value || "red";
    const cssVar = s === "red" ? "var(--crit)" : s === "green" ? "var(--ok)" : "var(--text)";
    p.style.setProperty("--c", cssVar);
    p.innerHTML = `<b>${E($("bh")?.value) || "Title"}</b><span>${E($("bm")?.value) || "Message"}</span>`;
  }

  function render() {
    nav();
    $("view").innerHTML = (V[S.tab] || V.ov)();
    if (S.tab === "al") prev();
  }

  /* ------------------------------------------------------------------------
     Modal Forms (Challenges, Files & Hints, Events, Suspend, Import)
     ------------------------------------------------------------------------ */
  function chForm(c) {
    c = c || {};
    const cats = ["Web", "Crypto", "Forensics", "Pwn", "Reverse", "Misc", "Network", "OSINT", "Linux"];
    if (c.category && !cats.includes(c.category)) cats.push(c.category);
    const isDyn = Boolean(c.is_dynamic);
    const exVal = c.expires_at ? c.expires_at.replace("Z", "").slice(0, 16) : "";
    const hintsHtml = (c.h_edit || [])
      .map(
        (h) =>
          `<div class="hint-row"><input type="text" class="ih-text" placeholder="Hint text..." value="${E(h.content)}">` +
          `<input type="number" class="ih-cost" min="0" max="10000" value="${E(h.cost)}">` +
          `<button type="button" class="b s d ih-rm">×</button></div>`
      )
      .join("");

    return (
      `<div class="fl">` +
      fld("Title", inp("t", c.title, "e.g. Acme Portal SQLi")) +
      `<div class="fl c2">` +
      fld("Category", `<select name="c">${cats.map((x) => `<option value="${E(x)}"${c.category === x ? " selected" : ""}>${E(x)}</option>`).join("")}</select>`) +
      fld("Static Points", inp("p", c.points != null ? c.points : 100, "100", "number")) +
      `</div>` +
      fld("Description", `<textarea name="d" placeholder="Instructions, target URL, or notes">${E(c.description || "")}</textarea>`) +
      `<label class="chk"><input type="checkbox" name="dyn" id="ch-dyn-cb"${isDyn ? " checked" : ""}> Enable dynamic scoring (points decay as solves increase)</label>` +
      `<div id="ch-dyn-box" class="fl c2" style="display:${isDyn ? "grid" : "none"};grid-template-columns:1fr 1fr 1fr;">` +
      fld("Initial Pts", inp("initp", c.initial_points || 500, "500", "number")) +
      fld("Min Pts", inp("minp", c.min_points || 100, "100", "number")) +
      fld("Decay", inp("decay", c.decay || 10, "10", "number")) +
      `</div>` +
      `<div class="fl c2">` +
      fld("Flag", inp("fl", c.flag || "", "FLAG{...}")) +
      fld("Matching", `<select name="m"><option value="static"${c.flag_type === "static" ? " selected" : ""}>exact (static)</option><option value="case_insensitive"${c.flag_type === "case_insensitive" ? " selected" : ""}>case_insensitive</option><option value="regex"${c.flag_type === "regex" ? " selected" : ""}>regex</option></select>`) +
      `</div>` +
      fld(
        "Expires at (UTC, leave blank for default/never)",
        `<div class="row"><input type="datetime-local" name="ex" id="ch-ex-inp" value="${E(exVal)}" style="flex:1">` +
          `<button type="button" class="b s" id="ch-ex-15">+15d</button><button type="button" class="b s" id="ch-ex-clr">Clear</button></div>`
      ) +
      `<div class="row" style="gap:18px;">` +
      `<label class="chk"><input type="checkbox" name="hid"${c.is_hidden ? " checked" : ""}> Hidden from players</label>` +
      `<label class="chk"><input type="checkbox" name="ai"${c.ai_hint_enabled === false ? "" : " checked"}> Enable AI hints</label>` +
      `</div>` +
      (!c.id
        ? `<div><label>Hints (optional)</label><div id="ch-hints-box" class="fl">${hintsHtml}</div><button type="button" class="b s" id="ch-add-hint" style="margin-top:8px;">+ Add Hint Row</button></div>` +
          fld(`Attach file (optional, max ${S.data.max_upload_mb || 25} MB)`, '<input type="file" name="f">')
        : "") +
      `</div>`
    );
  }

  function bindChFormHelpers() {
    const dynCb = $("ch-dyn-cb");
    const dynBox = $("ch-dyn-box");
    if (dynCb && dynBox) {
      dynCb.addEventListener("change", () => {
        dynBox.style.display = dynCb.checked ? "grid" : "none";
      });
    }
    const exInp = $("ch-ex-inp");
    const ex15 = $("ch-ex-15");
    const exClr = $("ch-ex-clr");
    if (ex15 && exInp) {
      ex15.onclick = () => {
        exInp.value = toLocalInputVal(new Date(Date.now() + 15 * 86400 * 1000));
      };
    }
    if (exClr && exInp) {
      exClr.onclick = () => {
        exInp.value = "";
      };
    }
    const addHintBtn = $("ch-add-hint");
    const hintsBox = $("ch-hints-box");
    if (addHintBtn && hintsBox) {
      addHintBtn.onclick = () => {
        const row = document.createElement("div");
        row.className = "hint-row";
        row.innerHTML =
          '<input type="text" class="ih-text" placeholder="Hint text...">' +
          '<input type="number" class="ih-cost" min="0" max="10000" value="15">' +
          '<button type="button" class="b s d ih-rm">×</button>';
        row.querySelector(".ih-rm").onclick = () => row.remove();
        hintsBox.appendChild(row);
      };
    }
  }

  async function openFilesAndHintsModal(chalId) {
    const c = await apiFetch(`/api/admin/challenges/${chalId}`, { method: "GET" });
    const filesHtml = (c.files || []).length
      ? c.files
          .map(
            (f) =>
              `<div class="li"><span>${E(f.name)} <span class="m">(${Math.max(1, Math.round(f.size / 1024))} KB)</span></span>` +
              `<span class="t"><button type="button" class="b s d" data-del-f="${f.id}">Delete</button></span></div>`
          )
          .join("")
      : '<div class="m">No files attached.</div>';

    const hintsHtml = (c.hints || []).length
      ? c.hints
          .map(
            (h) =>
              `<div class="li"><div><b>#${h.order}</b> (${h.cost} pts) — ${E(h.content)}</div>` +
              `<span class="t"><button type="button" class="b s d" data-del-h="${h.id}">Delete</button></span></div>`
          )
          .join("")
      : '<div class="m">No hints added.</div>';

    const body =
      `<div class="fl">` +
      `<div><label>Attached Files</label><div class="card" style="padding:12px;">${filesHtml}</div>` +
      `<div class="row" style="margin-top:10px;"><input type="file" id="fh-file" style="flex:1;"><button type="button" class="b p s" id="fh-up-btn">Upload File</button></div></div>` +
      `<div><label>Intel Hints</label><div class="card" style="padding:12px;">${hintsHtml}</div>` +
      `<div class="fl c2" style="margin-top:10px;"><input type="text" id="fh-hint-txt" placeholder="Hint content..."><div class="row"><input type="number" id="fh-hint-cost" value="15" min="0" style="width:90px;"><button type="button" class="b p s" id="fh-add-h-btn">Add Hint</button></div></div></div>` +
      `</div>`;

    modal(`Files & Hints // ${c.title}`, body, "Close", null, false, true);

    document.querySelectorAll("[data-del-f]").forEach((btn) => {
      btn.onclick = async () => {
        try {
          await apiFetch(`/api/admin/files/${btn.dataset.delF}`, { method: "DELETE" });
          await refreshState();
          await openFilesAndHintsModal(chalId);
          toast("File deleted");
        } catch (err) {
          toast(err.message, true);
        }
      };
    });

    document.querySelectorAll("[data-del-h]").forEach((btn) => {
      btn.onclick = async () => {
        try {
          await apiFetch(`/api/admin/hints/${btn.dataset.delH}`, { method: "DELETE" });
          await refreshState();
          await openFilesAndHintsModal(chalId);
          toast("Hint deleted");
        } catch (err) {
          toast(err.message, true);
        }
      };
    });

    $("fh-up-btn").onclick = async () => {
      const inpFile = $("fh-file");
      if (!inpFile?.files?.length) {
        toast("Choose a file first", true);
        return;
      }
      const fd = new FormData();
      fd.append("file", inpFile.files[0]);
      try {
        await apiFetch(`/api/admin/challenges/${chalId}/files`, { method: "POST", body: fd });
        await refreshState();
        await openFilesAndHintsModal(chalId);
        toast("File uploaded");
      } catch (err) {
        toast(err.message, true);
      }
    };

    $("fh-add-h-btn").onclick = async () => {
      const txt = ($("fh-hint-txt")?.value || "").trim();
      const cost = Math.max(0, parseInt($("fh-hint-cost")?.value || "15", 10) || 0);
      if (!txt) {
        toast("Enter hint text first", true);
        return;
      }
      try {
        await apiFetch(`/api/admin/challenges/${chalId}/hints`, {
          method: "POST",
          body: JSON.stringify({ content: txt, cost, order: (c.hints?.length || 0) + 1 }),
        });
        await refreshState();
        await openFilesAndHintsModal(chalId);
        toast("Hint added");
      } catch (err) {
        toast(err.message, true);
      }
    };
  }

  function toDatetimeLocalVal(raw) {
    const text = String(raw || "").trim();
    const m = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
    if (!m) return "2026-12-20T19:00";
    let mon = Number(m[2]);
    let day = Number(m[3]);
    if (mon > 12 && day >= 1 && day <= 12) {
      const tmp = day;
      day = mon;
      mon = tmp;
    }
    return `${m[1]}-${String(mon).padStart(2, "0")}-${String(day).padStart(2, "0")}T${m[4] || "00"}:${m[5] || "00"}`;
  }

  function formatEventDateLabel(dtLocal) {
    const m = String(dtLocal || "").match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
    if (!m) return "";
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const mon = months[Math.max(0, Math.min(11, Number(m[2]) - 1))] || "Dec";
    return `${mon} ${Number(m[3])}, ${m[1]} · ${m[4]}:${m[5]}`;
  }

  function bindEvFormHelpers() {
    const picker = $("ev-iso-picker");
    const dlInp = document.querySelector('#mf input[name="dl"]');
    if (!picker || !dlInp) return;
    let dlDirty = false;
    dlInp.addEventListener("input", () => {
      dlDirty = true;
    });
    picker.addEventListener("change", () => {
      const formatted = formatEventDateLabel(picker.value);
      if (formatted && !dlDirty) dlInp.value = formatted;
    });
  }

  function evForm(e) {
    e = e || {};
    const typeVal = e.is_hosted === false ? "ext" : "own";
    const slotsStr = (e.slots || []).join(", ");
    const pickerVal = toDatetimeLocalVal(e.iso || "2026-12-20T19:00:00");
    return (
      `<div class="fl">` +
      fld("Event type", `<select name="ty"><option value="own"${typeVal === "own" ? " selected" : ""}>Hosted by Black Hatters (our CTF)</option><option value="ext"${typeVal === "ext" ? " selected" : ""}>Organized by another campus</option></select>`) +
      fld("Event title", inp("t", e.t, "e.g. Black Hatters CTF 2.0")) +
      fld("Description", `<textarea name="d" placeholder="Short event summary">${E(e.desc || "")}</textarea>`) +
      `<div class="fl c2">` +
      fld("Countdown date & time", `<input type="datetime-local" name="iso" id="ev-iso-picker" value="${E(pickerVal)}" required>`) +
      fld("Display date line", inp("dl", e.d || "Dec 20, 2026 · 19:00", "Dec 20, 2026 · 19:00")) +
      `</div>` +
      `<div class="fl c2">` +
      fld("Filled spots", inp("s", e.s != null ? e.s : 0, "0", "number")) +
      fld("Total spots", inp("cap", e.cap != null ? e.cap : 60, "60", "number")) +
      `</div>` +
      `<div class="fl c2">` +
      fld("Entry fee (LKR, 0 = Free)", inp("fee", e.fee != null ? e.fee : 0, "300", "number")) +
      fld("Minimum players (0 = none)", inp("minp", e.minp != null ? e.minp : 0, "10", "number")) +
      `</div>` +
      fld("Registration popup note (optional)", inp("note", e.note || "", "e.g. Event proceeds only if at least 10 players register.")) +
      fld("Team members (comma separated, optional)", inp("tm", slotsStr, "DhanuX, Castiel")) +
      fld("Poster image (optional)", '<input type="file" name="po" accept="image/*">') +
      (e.img ? `<label class="chk"><input type="checkbox" name="rmimg"> Remove existing poster image</label>` : "") +
      `<label class="chk"><input type="checkbox" name="reg"${e.reg === false ? "" : " checked"}> Allow player registration</label>` +
      `</div>`
    );
  }

  /* ------------------------------------------------------------------------
     Actions Registry
     ------------------------------------------------------------------------ */
  const A = {
    cnew: () => {
      modal("New challenge", chForm(), "Create challenge", async (f, formEl) => {
        const t = (f.get("t") || "").trim();
        const fl = (f.get("fl") || "").trim();
        const desc = (f.get("d") || "").trim();
        if (!t || !fl || !desc) {
          toast("Title, description, and flag are required", true);
          return false;
        }
        const inlineHints = [];
        formEl.querySelectorAll(".hint-row").forEach((r) => {
          const content = (r.querySelector(".ih-text")?.value || "").trim();
          const cost = Math.max(0, parseInt(r.querySelector(".ih-cost")?.value || "15", 10) || 0);
          if (content) inlineHints.push({ content, cost });
        });
        const exRaw = (f.get("ex") || "").trim();
        const res = await apiFetch("/api/admin/challenges", {
          method: "POST",
          body: JSON.stringify({
            title: t,
            category: f.get("c"),
            description: desc,
            points: Number(f.get("p") || 100),
            is_dynamic: Boolean(f.get("dyn")),
            initial_points: Number(f.get("initp") || 500),
            min_points: Number(f.get("minp") || 100),
            decay: Number(f.get("decay") || 10),
            flag: fl,
            flag_type: f.get("m") || "static",
            is_hidden: Boolean(f.get("hid")),
            ai_hint_enabled: Boolean(f.get("ai")),
            expires_at: exRaw ? new Date(exRaw).toISOString() : "",
            hints: inlineHints.length ? inlineHints : null,
          }),
        });
        const fileObj = f.get("f");
        if (res.id && fileObj && fileObj.size > 0) {
          const fd = new FormData();
          fd.append("file", fileObj);
          await apiFetch(`/api/admin/challenges/${res.id}/files`, { method: "POST", body: fd });
        }
        addLog(`Created challenge ${t}`);
        await refreshState();
        toast("Challenge created");
      });
      bindChFormHelpers();
    },

    ced: async (id) => {
      const c = await apiFetch(`/api/admin/challenges/${id}`, { method: "GET" });
      modal("Edit challenge", chForm(c), "Save changes", async (f) => {
        const t = (f.get("t") || "").trim();
        const fl = (f.get("fl") || "").trim();
        const desc = (f.get("d") || "").trim();
        if (!t || !fl || !desc) {
          toast("Title, description, and flag are required", true);
          return false;
        }
        const exRaw = (f.get("ex") || "").trim();
        await apiFetch(`/api/admin/challenges/${id}`, {
          method: "PUT",
          body: JSON.stringify({
            title: t,
            category: f.get("c"),
            description: desc,
            points: Number(f.get("p") || 100),
            is_dynamic: Boolean(f.get("dyn")),
            initial_points: Number(f.get("initp") || 500),
            min_points: Number(f.get("minp") || 100),
            decay: Number(f.get("decay") || 10),
            flag: fl,
            flag_type: f.get("m") || "static",
            is_hidden: Boolean(f.get("hid")),
            ai_hint_enabled: Boolean(f.get("ai")),
            expires_at: exRaw ? new Date(exRaw).toISOString() : "",
          }),
        });
        addLog(`Edited challenge ${t}`);
        await refreshState();
        toast("Challenge updated");
      });
      bindChFormHelpers();
    },

    cfiles: async (id) => {
      await openFilesAndHintsModal(id);
    },

    ctg: async (id) => {
      const res = await apiFetch(`/api/admin/challenges/${id}/toggle-hide`, { method: "POST" });
      addLog(`${res.is_hidden ? "Hid" : "Unhid"} challenge #${id}`);
      await refreshState();
      toast(res.is_hidden ? "Challenge hidden" : "Challenge is now visible");
    },

    cdel: (id) => {
      const c = byId(S.data.ch, id);
      confirm2(
        "Delete challenge?",
        `<b>${E(c ? c.t : `#${id}`)}</b> and its hints and attached files will be permanently deleted.`,
        "Delete",
        async () => {
          await apiFetch(`/api/admin/challenges/${id}`, { method: "DELETE" });
          delete S.sel[id];
          addLog(`Deleted challenge #${id}`);
          await refreshState();
          toast("Challenge deleted");
        }
      );
    },

    bhide: async () => {
      const ids = Object.keys(S.sel).filter((k) => S.sel[k]).map(Number);
      if (!ids.length) return;
      await apiFetch("/api/admin/challenges/bulk-action", {
        method: "POST",
        body: JSON.stringify({ ids, action: "hide" }),
      });
      S.sel = {};
      addLog(`Hid ${ids.length} challenge(s)`);
      await refreshState();
      toast(`Hid ${ids.length} challenge(s)`);
    },

    bshow: async () => {
      const ids = Object.keys(S.sel).filter((k) => S.sel[k]).map(Number);
      if (!ids.length) return;
      await apiFetch("/api/admin/challenges/bulk-action", {
        method: "POST",
        body: JSON.stringify({ ids, action: "unhide" }),
      });
      S.sel = {};
      addLog(`Unhid ${ids.length} challenge(s)`);
      await refreshState();
      toast(`Unhid ${ids.length} challenge(s)`);
    },

    bdel: () => {
      const ids = Object.keys(S.sel).filter((k) => S.sel[k]).map(Number);
      if (!ids.length) return;
      confirm2(
        `Delete ${ids.length} challenge(s)?`,
        "The selected challenges, their hints, files, and solve logs will be deleted permanently.",
        "Delete all",
        async () => {
          await apiFetch("/api/admin/challenges/bulk-action", {
            method: "POST",
            body: JSON.stringify({ ids, action: "delete" }),
          });
          S.sel = {};
          addLog(`Deleted ${ids.length} challenge(s)`);
          await refreshState();
          toast(`Deleted ${ids.length} challenge(s)`);
        }
      );
    },

    bexp: () => {
      const ids = Object.keys(S.sel).filter((k) => S.sel[k]).map(Number);
      if (!ids.length) return;
      const defaultSetVal = toLocalInputVal(new Date(Date.now() + 15 * 86400 * 1000));
      const body =
        `<div class="fl">` +
        `<p style="color:var(--mute);margin:0;">Move expiry date forward or backward for <b>${ids.length}</b> selected challenge(s).</p>` +
        fld(
          "Adjustment mode",
          `<select name="mode" id="bexp-mode">` +
            `<option value="shift">Shift current expiry by days (+ / -)</option>` +
            `<option value="set">Set exact expiry date &amp; time</option>` +
            `<option value="clear">Remove expiry (Never expire)</option>` +
          `</select>`
        ) +
        `<div id="bexp-shift-box">` +
          fld("Days to move (+ forward, - backward)", `<div class="row"><input type="number" name="days" id="bexp-days" value="5" min="-3650" max="3650" style="flex:1;">` +
            `<button type="button" class="b s" data-bexp-delta="-5">-5d</button>` +
            `<button type="button" class="b s" data-bexp-delta="-1">-1d</button>` +
            `<button type="button" class="b s" data-bexp-delta="5">+5d</button>` +
            `<button type="button" class="b s" data-bexp-delta="15">+15d</button></div>`) +
          `<div class="m" style="margin-top:6px;">Challenges with no expiry will shift relative to now.</div>` +
        `</div>` +
        `<div id="bexp-set-box" style="display:none;">` +
          fld("New expiry date & time (local -> UTC)", `<div class="row"><input type="datetime-local" name="ex" id="bexp-dt" value="${defaultSetVal}" style="flex:1;">` +
            `<button type="button" class="b s" data-bexp-preset="-1">Expire now</button>` +
            `<button type="button" class="b s" data-bexp-preset="5">+5d</button>` +
            `<button type="button" class="b s" data-bexp-preset="15">+15d</button></div>`) +
        `</div>` +
        `</div>`;

      modal(`Change Expiry // ${ids.length} challenge(s)`, body, "Apply Expiry Change", async (f) => {
        const mode = f.get("mode") || "shift";
        const days = parseInt(f.get("days") || "0", 10) || 0;
        const exRaw = (f.get("ex") || "").trim();
        if (mode === "shift" && days === 0) {
          toast("Enter a non-zero number of days (e.g. 5 or -3)", true);
          return false;
        }
        if (mode === "set" && !exRaw) {
          toast("Pick a date and time first", true);
          return false;
        }
        const payload = {
          ids,
          mode,
          days,
          expires_at: mode === "set" && exRaw ? new Date(exRaw).toISOString() : null,
        };
        const res = await apiFetch("/api/admin/challenges/bulk-expiry", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        S.sel = {};
        const desc =
          mode === "clear"
            ? `Cleared expiry for ${res.affected} challenge(s)`
            : mode === "set"
              ? `Set expiry for ${res.affected} challenge(s)`
              : `Shifted expiry by ${days > 0 ? `+${days}` : days}d for ${res.affected} challenge(s)`;
        addLog(desc);
        await refreshState();
        toast(desc);
      });

      const modeSel = $("bexp-mode");
      const shiftBox = $("bexp-shift-box");
      const setBox = $("bexp-set-box");
      if (modeSel) {
        modeSel.addEventListener("change", () => {
          shiftBox.style.display = modeSel.value === "shift" ? "block" : "none";
          setBox.style.display = modeSel.value === "set" ? "block" : "none";
        });
      }
      document.querySelectorAll("[data-bexp-delta]").forEach((btn) => {
        btn.onclick = () => {
          if ($("bexp-days")) $("bexp-days").value = btn.dataset.bexpDelta;
        };
      });
      document.querySelectorAll("[data-bexp-preset]").forEach((btn) => {
        btn.onclick = () => {
          const d = Number(btn.dataset.bexpPreset);
          const dt = new Date(Date.now() + d * 86400 * 1000);
          if ($("bexp-dt")) $("bexp-dt").value = toLocalInputVal(dt);
        };
      });
    },

    cimp: () => {
      modal(
        "Bulk import challenges",
        `<div class="fl"><p style="color:var(--mute);margin:0;">Upload a JSON array or CSV (max 5 MB) of challenges with optional hints.</p>${fld("File (.json or .csv)", '<input type="file" name="file" accept=".json,.csv" required>')}</div>`,
        "Import",
        async (f) => {
          const fd = new FormData();
          const fileObj = f.get("file");
          if (!fileObj || !fileObj.size) {
            toast("Select a JSON or CSV file", true);
            return false;
          }
          fd.append("file", fileObj);
          const res = await apiFetch("/api/admin/challenges/bulk-import", { method: "POST", body: fd });
          addLog(`Bulk imported ${res.imported} challenge(s)`);
          await refreshState();
          toast(`Imported ${res.imported} challenge(s)`);
        }
      );
    },

    sctest: async (id) => {
      const flagVal = ($(`tf-in-${id}`)?.value || "").trim();
      if (!flagVal) return;
      const res = await apiFetch(`/api/admin/challenge-submissions/${id}/test-flag`, {
        method: "POST",
        body: JSON.stringify({ flag: flagVal }),
      });
      const el = $(`tf-res-${id}`);
      if (el) {
        el.innerHTML = res.matched ? badge("MATCHED", "ok") : badge("NO MATCH", "crit");
      }
    },

    scapp: (id) => {
      confirm2("Approve & publish?", "This will publish the submitted challenge into the live arena.", "Approve", async () => {
        await apiFetch(`/api/admin/challenge-submissions/${id}/approve`, { method: "POST" });
        addLog(`Approved challenge submission #${id}`);
        await refreshState();
        toast("Submission approved and published");
      });
    },

    screj: (id) => {
      modal(
        "Reject submission",
        fld("Feedback / Reason (optional)", '<textarea name="fb" placeholder="Explain why this submission was rejected..."></textarea>'),
        "Reject submission",
        async (f) => {
          await apiFetch(`/api/admin/challenge-submissions/${id}/reject`, {
            method: "POST",
            body: JSON.stringify({ feedback: (f.get("fb") || "").trim() }),
          });
          addLog(`Rejected challenge submission #${id}`);
          await refreshState();
          toast("Submission rejected");
        },
        true
      );
    },

    enew: () => {
      modal("New upcoming event", evForm(), "Create event", async (f) => {
        const t = (f.get("t") || "").trim();
        const desc = (f.get("d") || "").trim();
        if (!t || !desc) {
          toast("Event title and description are required", true);
          return false;
        }
        const fd = new FormData();
        const isOwn = f.get("ty") === "own";
        const isoRaw = String(f.get("iso") || "2026-12-20T19:00").trim();
        const isoFull = isoRaw.length === 16 ? `${isoRaw}:00` : isoRaw;
        fd.append("title", t);
        fd.append("description", desc);
        fd.append("badge_text", isOwn ? "Hosted by Black Hatters" : "Organized by another campus");
        fd.append("is_hosted", isOwn ? "true" : "false");
        fd.append("event_date_label", f.get("dl") || formatEventDateLabel(isoRaw) || "Dec 20, 2026 · 19:00");
        fd.append("countdown_iso", isoFull);
        fd.append("filled_spots", f.get("s") || "0");
        fd.append("total_spots", f.get("cap") || "60");
        fd.append("team_slots", f.get("tm") || "");
        fd.append("allow_registration", f.get("reg") ? "true" : "false");
        fd.append("entry_fee_lkr", f.get("fee") || "0");
        fd.append("min_players", f.get("minp") || "0");
        fd.append("registration_note", (f.get("note") || "").trim());
        const po = f.get("po");
        if (po && po.size > 0) fd.append("image", po);
        await apiFetch("/api/admin/events", { method: "POST", body: fd });
        addLog(`Created event ${t}`);
        await refreshState();
        toast("Event created");
      });
      bindEvFormHelpers();
    },

    eed: (id) => {
      const ev = byId(S.data.ev, id);
      if (!ev) return;
      modal("Edit event", evForm(ev), "Save changes", async (f) => {
        const fd = new FormData();
        const isOwn = f.get("ty") === "own";
        const isoRaw = String(f.get("iso") || ev.iso || "").trim();
        const isoFull = isoRaw.length === 16 ? `${isoRaw}:00` : isoRaw;
        fd.append("title", (f.get("t") || ev.t).trim());
        fd.append("description", (f.get("d") || ev.desc || "").trim());
        fd.append("badge_text", isOwn ? "Hosted by Black Hatters" : "Organized by another campus");
        fd.append("is_hosted", isOwn ? "true" : "false");
        fd.append("event_date_label", f.get("dl") || ev.d);
        fd.append("countdown_iso", isoFull || ev.iso);
        fd.append("filled_spots", f.get("s") || "0");
        fd.append("total_spots", f.get("cap") || "60");
        fd.append("team_slots", f.get("tm") || "");
        fd.append("allow_registration", f.get("reg") ? "true" : "false");
        fd.append("entry_fee_lkr", f.get("fee") || "0");
        fd.append("min_players", f.get("minp") || "0");
        fd.append("registration_note", (f.get("note") || "").trim());
        fd.append("remove_image", f.get("rmimg") ? "true" : "false");
        const po = f.get("po");
        if (po && po.size > 0) fd.append("image", po);
        await apiFetch(`/api/admin/events/${id}`, { method: "PUT", body: fd });
        addLog(`Updated event #${id}`);
        await refreshState();
        toast("Event updated");
      });
      bindEvFormHelpers();
    },

    evregs: async (id) => {
      const data = await apiFetch(`/api/admin/events/${id}/registrations`, { method: "GET" });
      const regs = data.registrations || [];
      const feeTxt = data.entry_fee_lkr > 0 ? `Rs. ${data.entry_fee_lkr}/=` : "Free";
      const minTxt = data.min_players > 0 ? `${data.filled_spots}/${data.min_players} minimum` : "No minimum";
      const body =
        `<div class="fl">` +
        `<div class="m" id="ev-reg-sum">Spots: <b>${data.filled_spots} / ${data.total_spots}</b> · Entry fee: <b>${E(feeTxt)}</b> · Minimum check: <b>${E(minTxt)}</b></div>` +
        `<div class="tw"><table><thead><tr><th>#</th><th>Player</th><th>Email</th><th>Joined</th><th></th></tr></thead><tbody id="ev-reg-tbody">` +
        (regs.length
          ? regs
              .map(
                (r, idx) =>
                  `<tr data-reg-row="${r.id}"><td>${idx + 1}</td><td><b>${E(r.username)}</b></td><td class="m">${E(r.email)}</td><td class="m">${E(r.created_at)}</td>` +
                  `<td class="ac"><button type="button" class="b s d ev-rm-reg" data-rid="${r.id}">Remove</button></td></tr>`
              )
              .join("")
          : '<tr><td colspan="5" class="empty">No players registered yet.</td></tr>') +
        `</tbody></table></div></div>`;
      modal(`Registrations — ${data.title}`, body, "Close", null, false, true);
      const tbody = $("ev-reg-tbody");
      if (tbody) {
        tbody.addEventListener("click", async (e) => {
          const btn = e.target.closest(".ev-rm-reg");
          if (!btn) return;
          const rid = btn.dataset.rid;
          btn.disabled = true;
          try {
            const res = await apiFetch(`/api/admin/events/${id}/registrations/${rid}`, { method: "DELETE" });
            const row = tbody.querySelector(`tr[data-reg-row="${rid}"]`);
            if (row) row.remove();
            if (!tbody.querySelector("tr")) {
              tbody.innerHTML = '<tr><td colspan="5" class="empty">No players registered yet.</td></tr>';
            }
            const sum = $("ev-reg-sum");
            if (sum) {
              const newMinTxt = data.min_players > 0 ? `${res.filled_spots}/${data.min_players} minimum` : "No minimum";
              sum.innerHTML = `Spots: <b>${res.filled_spots} / ${data.total_spots}</b> · Entry fee: <b>${E(feeTxt)}</b> · Minimum check: <b>${E(newMinTxt)}</b>`;
            }
            addLog(`Removed registration #${rid} from event #${id}`);
            await refreshState();
            toast("Registration removed");
          } catch (err) {
            btn.disabled = false;
            toast(err.message || "Failed to remove registration", true);
          }
        });
      }
    },

    edel: (id) => {
      const ev = byId(S.data.ev, id);
      confirm2("Delete event?", `<b>${E(ev ? ev.t : `#${id}`)}</b> will be removed from the Alerts page.`, "Delete", async () => {
        await apiFetch(`/api/admin/events/${id}`, { method: "DELETE" });
        addLog(`Deleted event #${id}`);
        await refreshState();
        toast("Event deleted");
      });
    },

    uv: async (id) => {
      const u = byId(S.data.us, id);
      const endpoint = u && u.v ? `/api/admin/users/${id}/unverify` : `/api/admin/users/${id}/verify`;
      await apiFetch(endpoint, { method: "POST" });
      addLog(`${u && u.v ? "Unverified" : "Verified"} user ${u ? u.n : id}`);
      await refreshState();
      toast(u && u.v ? "User unverified" : "User verified (+5d grace granted)");
    },

    ur: (id) => {
      const u = byId(S.data.us, id);
      if (!u) return;
      confirm2(
        u.r === "admin" ? `Demote ${E(u.n)}?` : `Make ${E(u.n)} an admin?`,
        `This updates system permissions for <b>${E(u.n)}</b>.`,
        "Confirm",
        async () => {
          const res = await apiFetch(`/api/admin/users/${id}/toggle-role`, { method: "POST" });
          addLog(`Changed role of ${u.n} to ${res.role}`);
          await refreshState();
          toast(`Role updated to ${res.role}`);
        }
      );
    },

    upw: (id) => {
      const u = byId(S.data.us, id);
      const genTemp = () => {
        const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
        let out = "BH-";
        for (let i = 0; i < 8; i++) out += chars[Math.floor(Math.random() * chars.length)];
        return out;
      };
      modal(
        `Reset password // ${u ? u.n : id}`,
        `<p style="color:var(--mute);margin:0 0 12px;">Give this temporary password to <b>${E(u ? u.n : id)}</b>. When they log in, they will be prompted to set whatever new password they want.</p>` +
          fld(
            "Temporary password (min 6 chars)",
            `<div class="row"><input type="text" name="pw" id="upw-inp" value="${genTemp()}" style="flex:1;"><button type="button" class="b s" id="upw-gen">Random</button></div>`
          ),
        "Set temp password",
        async (f) => {
          const pw = (f.get("pw") || "").trim();
          if (pw.length < 6) {
            toast("Password must be at least 6 characters", true);
            return false;
          }
          await apiFetch(`/api/admin/users/${id}/reset-password`, {
            method: "POST",
            body: JSON.stringify({ new_password: pw }),
          });
          addLog(`Reset password for ${u ? u.n : id} (user will set own password on login)`);
          await refreshState();
          toast(`Temp password set to "${pw}" — user will choose their own on login`);
        }
      );
      const genBtn = $("upw-gen");
      const pwInp = $("upw-inp");
      if (genBtn && pwInp) genBtn.onclick = () => { pwInp.value = genTemp(); };
    },

    us: async (id) => {
      const u = byId(S.data.us, id);
      if (!u) return;
      if (u.sus) {
        await apiFetch(`/api/admin/users/${id}/toggle-ban`, { method: "POST" });
        addLog(`Unsuspended ${u.n}`);
        await refreshState();
        toast(`Unsuspended ${u.n}`);
        return;
      }
      const body =
        `<div class="fl">` +
        fld("Suspension duration (days, 0 = indefinite)", '<input type="number" name="days" id="sus-d" value="5" min="0" max="365">') +
        fld("Reason", '<textarea name="reason" id="sus-r" placeholder="Reason shown on login and sent via notification..." required></textarea>') +
        `<div><label>Notice Preview</label><pre id="sus-prev" style="background:#070709;border:1px solid var(--line);border-radius:10px;padding:12px;color:var(--mute);font-size:12px;white-space:pre-wrap;"></pre></div>` +
        `</div>`;
      modal(`Suspend // ${u.n}`, body, "Suspend & Notify", async (f) => {
        const days = Math.max(0, parseInt(f.get("days") || "5", 10) || 0);
        const reason = (f.get("reason") || "").trim();
        if (!reason) {
          toast("Reason is required", true);
          return false;
        }
        const res = await apiFetch(`/api/admin/users/${id}/toggle-ban`, {
          method: "POST",
          body: JSON.stringify({ days, reason }),
        });
        addLog(`Suspended ${u.n} (${days}d)`);
        await refreshState();
        toast(res.email_sent ? "Suspended & email sent" : "Suspended & notice posted");
      }, true);

      const syncSusPreview = () => {
        const dVal = parseInt($("sus-d")?.value || "5", 10) || 0;
        const rVal = ($("sus-r")?.value || "").trim() || "[Your reason will appear here]";
        if ($("sus-prev")) {
          $("sus-prev").textContent =
            dVal > 0
              ? `Hi ${u.n},\n\nYour account is suspended for ${dVal} day(s).\nReason: ${rVal}\n\nTeam BlackHatters`
              : `Hi ${u.n},\n\nYour account has been suspended.\nReason: ${rVal}\n\nTeam BlackHatters`;
        }
      };
      $("sus-d")?.addEventListener("input", syncSusPreview);
      $("sus-r")?.addEventListener("input", syncSusPreview);
      syncSusPreview();
    },

    udel: (id) => {
      const u = byId(S.data.us, id);
      confirm2("Delete user?", `<b>${E(u ? u.n : `#${id}`)}</b> and all associated records will be deleted.`, "Delete user", async () => {
        await apiFetch(`/api/admin/users/${id}`, { method: "DELETE" });
        delete S.usel[id];
        addLog(`Deleted user #${id}`);
        await refreshState();
        toast("User deleted");
      });
    },

    days: async () => {
      const ids = Object.keys(S.usel).filter((k) => S.usel[k]).map(Number);
      if (!ids.length) {
        toast("Select at least one user checkbox first", true);
        return;
      }
      const days = Math.max(1, parseInt($("dy")?.value || "5", 10) || 5);
      const res = await apiFetch("/api/admin/users/extend-expired", {
        method: "POST",
        body: JSON.stringify({ user_ids: ids, days }),
      });
      S.usel = {};
      addLog(`Added +${days}d to ${res.challenges_extended} expired challenge(s) for ${res.users_updated} user(s)`);
      await refreshState();
      toast(`Extended ${res.challenges_extended} expired challenge(s) by +${days}d for ${res.users_updated} user(s)`);
    },

    rdays: () => {
      const ids = Object.keys(S.usel).filter((k) => S.usel[k]).map(Number);
      if (!ids.length) {
        toast("Select at least one user checkbox first", true);
        return;
      }
      confirm2(
        "Reset added challenge days?",
        `Remove all added expiry extensions for ${ids.length} selected user(s)?`,
        "Reset days",
        async () => {
          const res = await apiFetch("/api/admin/users/reset-extensions", {
            method: "POST",
            body: JSON.stringify({ user_ids: ids }),
          });
          S.usel = {};
          addLog(`Reset ${res.extensions_removed} extension(s) for ${res.users_reset} user(s)`);
          await refreshState();
          toast(`Reset ${res.extensions_removed} extension(s) for ${res.users_reset} user(s)`);
        }
      );
    },

    apapp: async (id) => {
      await apiFetch(`/api/admin/appeals/${id}/approve`, { method: "POST" });
      addLog(`Approved suspension appeal #${id}`);
      await refreshState();
      toast("Appeal approved & user unsuspended");
    },

    apdis: async (id) => {
      await apiFetch(`/api/admin/appeals/${id}/dismiss`, { method: "POST" });
      addLog(`Dismissed appeal #${id}`);
      await refreshState();
      toast("Appeal dismissed");
    },

    tban: async (id) => {
      const res = await apiFetch(`/api/admin/teams/${id}/toggle-ban`, { method: "POST" });
      addLog(`${res.is_banned ? "Banned" : "Unbanned"} team #${id}`);
      await refreshState();
      toast(res.is_banned ? "Team banned" : "Team unbanned");
    },

    send: async () => {
      const title = ($("bh")?.value || "").trim();
      const message = ($("bm")?.value || "").trim();
      if (!title || !message) {
        toast("Title and message are required", true);
        return;
      }
      const targetRaw = $("bt")?.value || "";
      await apiFetch("/api/admin/notifications", {
        method: "POST",
        body: JSON.stringify({
          kind: $("bc")?.value || "notification",
          severity: $("bs")?.value || "red",
          title,
          message,
          target_user_id: targetRaw ? Number(targetRaw) : null,
        }),
      });
      addLog(`Sent broadcast: ${title}`);
      await refreshState();
      toast("Broadcast sent");
    },

    adel: async (id) => {
      await apiFetch(`/api/admin/notifications/${id}`, { method: "DELETE" });
      addLog(`Deleted notification #${id}`);
      await refreshState();
      toast("Notification deleted");
    },

    start: async () => {
      await apiFetch("/api/admin/config", {
        method: "POST",
        body: JSON.stringify({ is_paused: false, start_time: new Date().toISOString().slice(0, 19) }),
      });
      addLog("Started CTF competition");
      await refreshState();
      toast("CTF is now live");
    },

    "qa-start": async () => {
      await A.start();
    },

    "qa-pause": async () => {
      const next = !S.data.ctf?.pause;
      await apiFetch("/api/admin/config", {
        method: "POST",
        body: JSON.stringify({ is_paused: next }),
      });
      addLog(next ? "Paused submissions" : "Resumed submissions");
      await refreshState();
      toast(next ? "Submissions paused" : "Submissions resumed");
    },

    end: () => {
      confirm2("End CTF now?", "Players will no longer be able to submit flags.", "End CTF", async () => {
        await apiFetch("/api/admin/config", {
          method: "POST",
          body: JSON.stringify({ end_time: new Date().toISOString().slice(0, 19) }),
        });
        addLog("Ended CTF competition");
        await refreshState();
        toast("CTF ended");
      });
    },

    clr: async () => {
      await apiFetch("/api/admin/config", {
        method: "POST",
        body: JSON.stringify({ start_time: "", end_time: "", is_paused: false }),
      });
      addLog("Cleared CTF start/end timers");
      await refreshState();
      toast("Timers cleared");
    },

    savect: async () => {
      await apiFetch("/api/admin/config", {
        method: "POST",
        body: JSON.stringify({
          title: $("pt")?.value || "BlackHatters CTF",
          user_mode: $("pm")?.value || "users",
          start_time: $("ps")?.value || "",
          end_time: $("pe")?.value || "",
          is_paused: Boolean($("pp")?.checked),
          is_frozen: Boolean($("pf")?.checked),
          require_kali_for_challenges: Boolean($("pk")?.checked),
          ai_hints_enabled: Boolean($("pa")?.checked),
          ai_hint_limit_per_user: Math.max(1, parseInt($("pl")?.value || "5", 10) || 5),
          ai_hint_cost: Math.max(0, parseInt($("pc")?.value || "5", 10) || 0),
          ctf_rules: $("pr")?.value || "",
        }),
      });
      addLog("Saved CTF settings & rules");
      await refreshState();
      toast("Configuration saved");
    },

    thres: async (id) => {
      await apiFetch(`/api/admin/threats/${id}/resolve`, { method: "POST" });
      addLog(`Resolved threat #${id}`);
      await refreshState();
      toast("Threat marked resolved");
    },

    thdel: async (id) => {
      await apiFetch(`/api/admin/threats/${id}`, { method: "DELETE" });
      addLog(`Deleted threat #${id}`);
      await refreshState();
      toast("Threat deleted");
    },

    bk: () => {
      S.lastBk = "Just now";
      addLog("Downloaded platform JSON snapshot");
      const bkEl = $("bk");
      if (bkEl) bkEl.textContent = "Just now";
      toast("Downloading JSON snapshot...");
    },
  };

  /* ------------------------------------------------------------------------
     Global Event Delegation
     ------------------------------------------------------------------------ */
  document.addEventListener("click", async (e) => {
    const tabBtn = e.target.closest("[data-t]");
    if (tabBtn) {
      S.tab = tabBtn.dataset.t;
      S.sel = {};
      try {
        sessionStorage.setItem("bh_admin_ui_tab", S.tab);
      } catch {
        // Ignore storage errors
      }
      render();
      return;
    }

    const actEl = e.target.closest("[data-a]");
    if (actEl && A[actEl.dataset.a]) {
      const rawId = actEl.dataset.i;
      const arg = rawId != null && rawId !== "" && !isNaN(rawId) ? Number(rawId) : rawId;
      try {
        await A[actEl.dataset.a](arg);
      } catch (err) {
        toast(err.message || "Action failed", true);
      }
    }
  });

  document.addEventListener("change", (e) => {
    const t = e.target;
    if (t.id === "ch-all-cb") {
      const f = S.f;
      (S.data.ch || []).forEach((c) => {
        const q = (f.ch || "").trim().toLowerCase();
        const visible =
          (!q || `${c.t} ${c.c}`.toLowerCase().includes(q)) &&
          (f.chc === "all" || c.c.toLowerCase() === f.chc.toLowerCase()) &&
          (f.chs === "all" || (f.chs === "hid" ? c.hid : !c.hid));
        if (visible) {
          if (t.checked) S.sel[c.id] = 1;
          else delete S.sel[c.id];
        }
      });
      $("tbl").innerHTML = chRows();
      return;
    }
    if (t.dataset.s) {
      if (t.checked) S.sel[t.dataset.s] = 1;
      else delete S.sel[t.dataset.s];
      $("tbl").innerHTML = chRows();
      return;
    }
    if (t.id === "us-all-cb") {
      const q = (S.f.us || "").trim().toLowerCase();
      (S.data.us || []).forEach((u) => {
        if (!q || `${u.n} ${u.e} ${u.tm}`.toLowerCase().includes(q)) {
          if (t.checked) S.usel[u.id] = 1;
          else delete S.usel[u.id];
        }
      });
      $("tbl").innerHTML = usRows();
      return;
    }
    if (t.dataset.us) {
      if (t.checked) S.usel[t.dataset.us] = 1;
      else delete S.usel[t.dataset.us];
      return;
    }
    if (t.id === "fc") {
      S.f.chc = t.value;
      $("tbl").innerHTML = chRows();
    } else if (t.id === "fs") {
      S.f.chs = t.value;
      $("tbl").innerHTML = chRows();
    } else if (t.id === "sr") {
      S.f.slr = t.value;
      $("tbl").innerHTML = slRows();
    } else if (t.id === "bs") {
      prev();
    }
  });

  document.addEventListener("input", (e) => {
    const t = e.target;
    if (t.id === "fq") {
      S.f.ch = t.value;
      $("tbl").innerHTML = chRows();
    } else if (t.id === "uq") {
      S.f.us = t.value;
      $("tbl").innerHTML = usRows();
    } else if (t.id === "sq") {
      S.f.sl = t.value;
      $("tbl").innerHTML = slRows();
    } else if (t.id === "bh" || t.id === "bm" || t.id === "bs") {
      prev();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && $("mov")) closeModal();
  });

  const logoutBtn = $("lo");
  if (logoutBtn) {
    logoutBtn.onclick = async () => {
      try {
        await apiFetch("/api/auth/logout", { method: "POST" });
      } catch {
        // Redirect regardless
      }
      window.location.href = "/";
    };
  }

  render();
})();
