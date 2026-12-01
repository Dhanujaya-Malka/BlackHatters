/**
 * BlackHatters // User Challenge Submission Wizard Controller
 */

(function (BH) {
  "use strict";

  const seedEl = document.getElementById("submit-seed");
  if (!seedEl) return;

  const seed = JSON.parse(seedEl.textContent || "{}");
  const ALLOWED_EXT = new Set(
    "7z bin c cap cpp csv elf gif gz h html img jpeg jpg js json log md mp3 pcap pcapng pdf png py raw tar tgz txt wav xml yaml yml zip".split(" ")
  );
  const CATS = ["Web", "Crypto", "Pwn", "Reverse", "Forensics", "Misc"];

  const S = {
    mode: "static",
    cat: "Web",
    files: [],
    hints: [],
    match: "static",
    budget: Number(seed.budget || 0),
    subs: Array.isArray(seed.subs) ? seed.subs : [],
  };

  const $ = (id) => document.getElementById(id);

  function pts() {
    const v = parseInt($("sub-pn").value, 10);
    return Number.isNaN(v) ? 0 : v;
  }

  function fmtSize(n) {
    return n > 1048576
      ? (n / 1048576).toFixed(1) + " MB"
      : Math.max(1, Math.round(n / 1024)) + " KB";
  }

  function fileExt(name) {
    const i = name.lastIndexOf(".");
    return i < 0 ? "" : name.slice(i + 1).toLowerCase();
  }

  function fileErr(f) {
    if (!ALLOWED_EXT.has(fileExt(f.name))) return "File type not allowed";
    if (f.size > 10 * 1024 * 1024) return "Over 10 MB";
    return "";
  }

  function renderCats() {
    const box = $("sub-cats");
    box.innerHTML = "";
    CATS.forEach((c) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "sub-chip" + (c === S.cat ? " on" : "");
      b.textContent = c;
      b.addEventListener("click", () => {
        S.cat = c;
        renderCats();
      });
      box.appendChild(b);
    });
  }

  function renderFiles() {
    const fl = $("sub-fl");
    fl.innerHTML = "";
    S.files.forEach((f, idx) => {
      const err = fileErr(f);
      const row = document.createElement("div");
      row.className = "sub-file" + (err ? " bad" : "");

      const nm = document.createElement("span");
      nm.textContent = f.name;
      row.appendChild(nm);

      if (err) {
        const em = document.createElement("em");
        em.textContent = err;
        row.appendChild(em);
      }

      const sz = document.createElement("span");
      sz.className = "sz";
      sz.textContent = fmtSize(f.size);
      row.appendChild(sz);

      const rm = document.createElement("button");
      rm.type = "button";
      rm.setAttribute("aria-label", "Remove file");
      rm.textContent = "×";
      rm.addEventListener("click", () => {
        S.files.splice(idx, 1);
        renderFiles();
      });
      row.appendChild(rm);
      fl.appendChild(row);
    });

    if (S.files.length > 3) {
      const e = document.createElement("div");
      e.className = "sub-err";
      e.textContent = "Maximum 3 files.";
      fl.appendChild(e);
    }
    check();
  }

  function renderHints() {
    const hl = $("sub-hl");
    hl.innerHTML = "";
    S.hints.forEach((h, idx) => {
      const row = document.createElement("div");
      row.className = "sub-hint";

      const txt = document.createElement("input");
      txt.type = "text";
      txt.value = h.t;
      txt.placeholder = `Hint ${idx + 1}`;
      txt.addEventListener("input", () => {
        S.hints[idx].t = txt.value;
        check();
      });

      const cst = document.createElement("input");
      cst.type = "text";
      cst.inputMode = "numeric";
      cst.value = h.c;
      cst.addEventListener("input", () => {
        S.hints[idx].c = cst.value;
        check();
      });

      const rm = document.createElement("button");
      rm.type = "button";
      rm.setAttribute("aria-label", "Remove hint");
      rm.textContent = "×";
      rm.addEventListener("click", () => {
        S.hints.splice(idx, 1);
        renderHints();
      });

      row.append(txt, cst, rm);
      hl.appendChild(row);
    });
    $("sub-ah").classList.toggle("hidden", S.hints.length >= 3);
    check();
  }

  function renderSubs() {
    $("sub-nsub").textContent = String(S.subs.length);
    const topCoins = $("sub-top-coins");
    if (topCoins) topCoins.textContent = String(S.budget);

    const sl = $("sub-sl");
    sl.innerHTML = "";
    if (!S.subs.length) {
      const empty = document.createElement("div");
      empty.className = "sub-empty";
      empty.textContent = "No submissions yet. Your challenges will show up here.";
      sl.appendChild(empty);
      check();
      return;
    }

    S.subs.forEach((s, idx) => {
      const row = document.createElement("div");
      row.className = "sub-i";

      const left = document.createElement("div");
      const t = document.createElement("div");
      t.className = "t";
      t.textContent = s.title;
      const m = document.createElement("div");
      m.className = "m";
      m.textContent = `${s.category} · ${s.points} pts · ${s.mode === "static" ? "Static files" : "Hosted service"} · ${s.created_at || ""}`;
      left.append(t, m);

      if (s.admin_feedback) {
        const fb = document.createElement("div");
        fb.style.cssText = "font-size:12px; color:#ff4d5e; margin-top:4px;";
        fb.textContent = `Admin note: ${s.admin_feedback}`;
        left.appendChild(fb);
      }

      const st = document.createElement("span");
      st.className = "sub-st " + (s.status === "approved" ? "ok" : s.status === "rejected" ? "bad" : "pend");
      st.textContent =
        s.status === "approved"
          ? "Approved (Live)"
          : s.status === "rejected"
          ? "Rejected (Refunded)"
          : "Pending review";

      row.append(left, st);

      if (s.status === "pending") {
        const wBtn = document.createElement("button");
        wBtn.type = "button";
        wBtn.className = "sub-mini";
        wBtn.textContent = "Withdraw";
        wBtn.addEventListener("click", async () => {
          try {
            const res = await BH.apiFetch(`/api/submissions/${s.id}/withdraw`, { method: "POST" });
            S.budget = Number(res.available_points || 0);
            S.subs.splice(idx, 1);
            renderSubs();
          } catch (err) {
            alert(err.message);
          }
        });
        row.appendChild(wBtn);
      }

      sl.appendChild(row);
    });
    check();
  }

  function check() {
    const p = pts();
    const ti = $("sub-ti").value.trim();
    const de = $("sub-de").value;
    const fg = $("sub-fg").value.trim();
    const tg = $("sub-tg").value.trim();

    const pOk = p >= 10 && p <= 3000;
    const bOk = p <= S.budget;
    $("sub-pe").textContent = !pOk ? "Enter a number from 10 to 3,000." : "";

    const filesValid = S.files.length <= 3 && S.files.every((f) => !fileErr(f));
    const fOk =
      S.mode === "static"
        ? S.files.length >= 1 && filesValid
        : /^(https?:\/\/\S+|nc\s+\S+\s+\d+)$/i.test(tg) && filesValid;
    $("sub-te").textContent =
      S.mode === "hosted" && tg && !fOk ? "Use a link like https://… or nc host port." : "";

    const dOk = de.trim().length >= 30 && /BH\{/.test(de);
    $("sub-dr").textContent =
      de.trim() && !dOk ? "Write at least 30 characters and mention the flag format BH{...}." : "";
    $("sub-dc").textContent = `${de.length} characters`;

    const gOk = S.match === "regex" ? fg.length > 0 : /^BH\{.+\}$/.test(fg);
    $("sub-fe").textContent = fg && !gOk ? "Flag should look like BH{...}." : "";

    const hOk = S.hints.every((h) => {
      const c = parseInt(h.c, 10);
      return h.t.trim() && c > 0 && (!pOk || c < p);
    });
    const tOk = ti.length >= 5;

    const steps = [tOk && pOk && bOk, fOk, dOk, gOk, $("sub-cf").checked && hOk];
    ["s2", "s3", "s4", "s5"].forEach((id, i) => {
      $(id).classList.toggle("ok", [tOk && pOk, fOk, dOk, gOk][i]);
    });
    $("s1").classList.add("ok");

    const items = [
      ["Title and points look good", tOk && pOk && bOk],
      [S.mode === "static" ? "1 to 3 allowed files added" : "Working URL or nc host added", fOk],
      ["Description mentions the flag format", dOk],
      ["Flag is set and matches BH{...}", gOk],
      ["Hint costs are lower than total points", hOk],
    ];
    const ck = $("sub-ck");
    ck.innerHTML = "";
    items.forEach(([label, ok]) => {
      const li = document.createElement("li");
      if (ok) li.className = "ok";
      const icon = document.createElement("i");
      icon.textContent = ok ? "✓" : "";
      li.append(icon, document.createTextNode(label));
      ck.appendChild(li);
    });

    const done = steps.filter(Boolean).length;
    $("sub-pt").textContent = `${done} of 5 steps done`;
    $("sub-pb").style.width = `${(done / 5) * 100}%`;

    const after = S.budget - p;
    $("sub-kb").textContent = `${S.budget} pts`;
    $("sub-kc").textContent = `-${p} pts`;
    $("sub-ka").textContent = `${after} pts`;
    $("sub-kt").classList.toggle("over", after < 0);

    const denom = Math.max(3000, S.budget, 1);
    $("sub-b1").style.width = `${Math.min(100, (p / denom) * 100)}%`;
    $("sub-b2").style.width = `${Math.max(0, Math.min(100 - (p / denom) * 100, (after / denom) * 100))}%`;
    $("sub-ke").textContent =
      after < 0 ? `Not enough monthly points (${S.budget} remaining). Lower the points.` : "";
    $("sub-go").disabled = done < 5;
  }

  function showPane(p) {
    ["up", "gd", "my"].forEach((k) => {
      const el = $(`sub-pane-${k}`);
      if (el) el.classList.toggle("on", k === p);
    });
    $("sub-tabs").querySelectorAll(".sub-tab").forEach((b) => {
      b.classList.toggle("on", b.getAttribute("data-p") === p);
    });
  }

  // Event wiring
  $("sub-tabs").addEventListener("click", (e) => {
    const b = e.target.closest(".sub-tab");
    if (b) showPane(b.getAttribute("data-p"));
  });

  const dz = $("sub-dz");
  const fi = $("sub-fi");
  dz.addEventListener("click", () => fi.click());
  dz.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      fi.click();
    }
  });
  fi.addEventListener("change", () => {
    for (let i = 0; i < fi.files.length; i++) S.files.push(fi.files[i]);
    fi.value = "";
    renderFiles();
  });
  ["dragover", "dragenter"].forEach((ev) =>
    dz.addEventListener(ev, (e) => {
      e.preventDefault();
      dz.classList.add("hov");
    })
  );
  ["dragleave", "drop"].forEach((ev) =>
    dz.addEventListener(ev, (e) => {
      e.preventDefault();
      dz.classList.remove("hov");
    })
  );
  dz.addEventListener("drop", (e) => {
    if (e.dataTransfer && e.dataTransfer.files) {
      for (let i = 0; i < e.dataTransfer.files.length; i++) S.files.push(e.dataTransfer.files[i]);
      renderFiles();
    }
  });

  document.querySelectorAll(".sub-opt").forEach((b) => {
    b.addEventListener("click", () => {
      S.mode = b.getAttribute("data-m");
      document.querySelectorAll(".sub-opt").forEach((x) => x.classList.toggle("on", x === b));
      const st = S.mode === "static";
      $("sub-hs").classList.toggle("hidden", st);
      const optLbl = $("sub-opt-files-lbl");
      if (optLbl) optLbl.classList.toggle("hidden", st);
      $("sub-s3t").textContent = st ? "Upload your files" : "Connection info & optional files";
      $("sub-s3h").textContent = st
        ? "Drop up to 3 files. Never put the real flag inside the files."
        : "Provide a reachable URL or nc host/port, plus optional helper files (up to 3).";
      check();
    });
  });

  $("sub-pr").addEventListener("input", () => {
    $("sub-pn").value = $("sub-pr").value;
    check();
  });
  $("sub-pn").addEventListener("input", () => {
    const v = pts();
    if (v >= 10 && v <= 3000) $("sub-pr").value = String(v);
    check();
  });
  ["sub-ti", "sub-tg", "sub-de", "sub-fg", "sub-cf"].forEach((id) => {
    $(id).addEventListener("input", check);
    $(id).addEventListener("change", check);
  });

  $("sub-tpl").addEventListener("click", (e) => {
    e.preventDefault();
    if (!$("sub-de").value.trim()) {
      $("sub-de").value = "Scenario: \nWhat to inspect: \nGoal: \nFlag format: BH{...}";
    }
    $("sub-de").focus();
    check();
  });

  $("sub-mt").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    S.match = b.getAttribute("data-v");
    $("sub-mt").querySelectorAll("button").forEach((x) => x.classList.toggle("on", x === b));
    check();
  });

  $("sub-ah").addEventListener("click", () => {
    S.hints.push({ t: "", c: "15" });
    renderHints();
  });

  $("sub-go").addEventListener("click", async () => {
    const btn = $("sub-go");
    const msgEl = $("sub-submit-msg");
    btn.disabled = true;
    msgEl.textContent = "";
    msgEl.className = "msg";

    const fd = new FormData();
    fd.append("mode", S.mode);
    fd.append("title", $("sub-ti").value.trim());
    fd.append("category", S.cat);
    fd.append("points", String(pts()));
    fd.append("description", $("sub-de").value.trim());
    fd.append("connection_info", $("sub-tg").value.trim());
    fd.append("flag", $("sub-fg").value.trim());
    fd.append("flag_type", S.match);
    fd.append(
      "hints_json",
      JSON.stringify(S.hints.map((h) => ({ content: h.t.trim(), cost: parseInt(h.c, 10) || 0 })))
    );
    S.files.forEach((f) => fd.append("files", f));

    try {
      const res = await BH.apiFetch("/api/submissions", { method: "POST", body: fd });
      S.budget = Number(res.available_points || 0);
      if (res.submission) S.subs.unshift(res.submission);

      $("sub-ti").value = "";
      $("sub-de").value = "";
      $("sub-fg").value = "";
      $("sub-tg").value = "";
      $("sub-cf").checked = false;
      S.files = [];
      S.hints = [];
      $("sub-pn").value = "100";
      $("sub-pr").value = "100";
      renderFiles();
      renderHints();
      renderSubs();
      showPane("my");
    } catch (err) {
      msgEl.textContent = err.message || "Submission failed.";
      msgEl.className = "msg err";
      btn.disabled = false;
    }
  });

  renderCats();
  renderFiles();
  renderHints();
  renderSubs();
})(window.BH);
