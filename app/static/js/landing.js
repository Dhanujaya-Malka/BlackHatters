/**
 * BlackHatters // Landing Page Interactions, Gallery Parallax & Stealth Terminal
 */

(function () {
  "use strict";

  const reduce = window.BH ? window.BH.reduceMotion : false;
  const sig = window.BH && window.BH.getPageSignal ? window.BH.getPageSignal() : undefined;

  /* 1. Boot Screen (plays on initial root load only, skipped on PJAX or anchor jump) */
  const boot = document.getElementById("boot");
  if (boot) {
    if (window.location.hash || (window.BH && window.BH.isPjaxNav)) {
      boot.classList.add("done");
    } else {
      boot.addEventListener("click", () => boot.classList.add("done"));
      const bootT = setTimeout(() => boot.classList.add("done"), reduce ? 100 : 2300);
      if (window.BH && window.BH.onCleanup) window.BH.onCleanup(() => clearTimeout(bootT));
    }
  }

  /* 2. Reveal + Animated Counters */
  function countUp(el) {
    const end = Number(el.getAttribute("data-count") || 0);
    const suf = el.getAttribute("data-suffix") || "";
    let n = 0;
    function step() {
      n += Math.max(1, end / 36);
      if (n >= end) {
        el.textContent = `${end}${suf}`;
      } else {
        el.textContent = `${Math.floor(n)}${suf}`;
        requestAnimationFrame(step);
      }
    }
    step();
  }

  const io = new IntersectionObserver(
    (entries) => {
      entries.forEach((e) => {
        if (e.isIntersecting) {
          e.target.classList.add("active");
          e.target.querySelectorAll("[data-count]").forEach(countUp);
          io.unobserve(e.target);
        }
      });
    },
    { threshold: 0.14 }
  );
  document.querySelectorAll(".reveal").forEach((el) => io.observe(el));

  /* 3. Scroll Gallery: Clip-path Reveal + Parallax */
  const shots = Array.from(document.querySelectorAll(".shot"));
  let ticking = false;

  function updateShots() {
    const vh = window.innerHeight || 800;
    shots.forEach((el) => {
      const r = el.getBoundingClientRect();
      const p = reduce ? 1 : Math.min(1, Math.max(0, (vh - r.top) / (vh * 0.75)));
      el.style.setProperty("--p", p.toFixed(3));
      if (!reduce) {
        el.style.setProperty("--y", `${((r.top + r.height / 2 - vh / 2) * -0.08).toFixed(1)}px`);
      }
    });
    ticking = false;
  }

  if (shots.length > 0) {
    window.addEventListener(
      "scroll",
      () => {
        if (!ticking) {
          ticking = true;
          requestAnimationFrame(updateShots);
        }
      },
      { passive: true, signal: sig }
    );
    window.addEventListener("resize", updateShots, { signal: sig });
    updateShots();
  }

  /* 4. Typing Tagline */
  const typed = document.getElementById("typed");
  if (typed) {
    const lines = [
      "> ethical hacking",
      "> penetration testing",
      "> CTF & red teaming",
      "> server hardening",
    ];
    let li = 0;
    let ci = 0;
    let del = false;
    let typeTimer = null;
    let stopped = false;

    if (window.BH && window.BH.onCleanup) {
      window.BH.onCleanup(() => {
        stopped = true;
        clearTimeout(typeTimer);
      });
    }

    function typeLoop() {
      if (stopped) return;
      const s = lines[li];
      typed.textContent = s.slice(0, ci);
      if (!del && ci < s.length) {
        ci += 1;
        typeTimer = setTimeout(typeLoop, 65);
      } else if (!del) {
        del = true;
        typeTimer = setTimeout(typeLoop, 1300);
      } else if (ci > 0) {
        ci -= 1;
        typeTimer = setTimeout(typeLoop, 32);
      } else {
        del = false;
        li = (li + 1) % lines.length;
        typeTimer = setTimeout(typeLoop, 280);
      }
    }

    if (reduce) {
      typed.textContent = lines[0];
    } else {
      typeTimer = setTimeout(typeLoop, (window.location.hash || (window.BH && window.BH.isPjaxNav)) ? 350 : 2600);
    }
  }

  /* 5. Glitch Headline */
  const glitchEl = document.getElementById("glitch");
  if (glitchEl && !reduce) {
    const glitchTimer = setInterval(() => {
      glitchEl.classList.remove("on");
      void glitchEl.offsetWidth;
      glitchEl.classList.add("on");
    }, 4500);
    if (window.BH && window.BH.onCleanup) {
      window.BH.onCleanup(() => clearInterval(glitchTimer));
    }
  }

  /* 6. Live Scrolling Telemetry Ticker */
  const ticker = document.getElementById("ticker");
  if (ticker) {
    const items = [
      ["THREAT LEVEL: ", "LOW"],
      ["NODES ONLINE: ", "128"],
      ["INTRUSIONS: ", "0"],
      ["ENCRYPTION: ", "AES-256"],
      ["UPTIME: ", "99.99%"],
      ["SCAN: ", "COMPLETE"],
    ];

    function appendBatch() {
      items.forEach(([label, val]) => {
        const span = document.createElement("span");
        span.appendChild(document.createTextNode(label));
        const b = document.createElement("b");
        b.textContent = val;
        span.appendChild(b);
        ticker.appendChild(span);
      });
    }
    appendBatch();
    appendBatch();
  }

  /* 7. 3D Tilt + Radial Spotlight on Operation Cards */
  document.querySelectorAll(".card").forEach((c) => {
    c.addEventListener("mousemove", (e) => {
      const r = c.getBoundingClientRect();
      const x = e.clientX - r.left;
      const y = e.clientY - r.top;
      c.style.setProperty("--mx", `${x}px`);
      c.style.setProperty("--my", `${y}px`);
      if (!reduce) {
        const rx = (0.5 - y / r.height) * 10;
        const ry = (x / r.width - 0.5) * 10;
        c.style.transform = `rotateX(${rx}deg) rotateY(${ry}deg) translateY(-6px)`;
      }
    });
    c.addEventListener("mouseleave", () => {
      c.style.transform = "";
    });
  });

  /* 8. Interactive Terminal + Hidden Gate Command */
  const termBox = document.getElementById("terminal-box");
  const out = document.getElementById("term-output");
  const inp = document.getElementById("term-input");

  if (termBox && out && inp) {
    termBox.addEventListener("click", () => inp.focus());

    const ASCII_BANNER = [
      " ____  _        _    ____ _  __  _   _    _  _____ _____ _____ ____  ____  ",
      "| __ )| |      / \\  / ___| |/ / | | | |  / \\|_   _|_   _| ____|  _ \\/ ___| ",
      "|  _ \\| |     / _ \\| |   | ' /  | |_| | / _ \\ | |   | | |  _| | |_) \\___ \\ ",
      "| |_) | |___ / ___ \\ |___| . \\  |  _  |/ ___ \\| |   | | | |___|  _ < ___) |",
      "|____/|_____/_/   \\_\\____|_|\\_\\ |_| |_/_/   \\_\\_|   |_| |_____|_| \\_\\____/ ",
    ].join("\n");

    const ASCII_HAT = [
      "           .-------------------------.",
      "         .'  _______________________  '.",
      "        /   /  ###################  \\   \\",
      "   ____/___/___###################___\\___\\____",
      "  '-------------------------------------------'",
      "      \\   [>======]       [======<]   /",
      "       \\     \\  \\   .---.   /  /     /",
      "        \\     '---.       .---'     /",
      "         \\         '-----'         /",
      "          '--[ BLACKHATTERS SEC ]--'",
    ].join("\n");

    const commands = {
      help: "Available commands: whoami, mission, status, skills, scan, banner, ascii, date, clear",
      whoami: "Black Hatters — Offensive & Defensive Cybersecurity Collective.",
      mission: "Break systems ethically. Share knowledge. Defend the digital frontier.",
      status: "[OK] All nodes operational. Firewall active. Tailscale private mesh online.",
      skills: "pentest • CTF • reverse engineering • crypto • forensics • hardening",
      banner: ASCII_BANNER,
      ascii: ASCII_HAT,
      date: () => new Date().toUTCString(),
    };

    function printLine(text, color, isPre) {
      const el = document.createElement(isPre ? "pre" : "div");
      el.style.color = color || "#a1a1aa";
      el.style.marginBottom = "8px";
      if (isPre) {
        el.style.fontFamily = "inherit";
        el.style.fontSize = "0.7rem";
        el.style.lineHeight = "1.15";
        el.style.whiteSpace = "pre";
        el.style.overflowX = "auto";
        el.textContent = text;
        out.insertBefore(el, inp.parentElement);
        out.scrollTop = out.scrollHeight;
        return;
      }
      out.insertBefore(el, inp.parentElement);
      if (reduce) {
        el.textContent = text;
        return;
      }
      let i = 0;
      (function typeChar() {
        el.textContent = text.slice(0, ++i);
        out.scrollTop = out.scrollHeight;
        if (i < text.length) setTimeout(typeChar, 9);
      })();
    }

    function runCmd(rawCmd) {
      const cmd = rawCmd.trim().toLowerCase();
      const row = inp.parentElement;
      if (!cmd) return;

      if (cmd === "clear") {
        Array.from(out.children).forEach((child) => {
          if (child !== row) child.remove();
        });
        inp.value = "";
        inp.focus();
        return;
      }

      const line = document.createElement("div");
      const promptSpan = document.createElement("span");
      promptSpan.className = "prompt";
      promptSpan.textContent = "root@blackhatters:~$ ";
      line.appendChild(promptSpan);
      line.appendChild(document.createTextNode(cmd));
      out.insertBefore(line, row);

      const gatePath = document.body.getAttribute("data-gate-path") || "/gate";
      const isLoggedIn = document.body.getAttribute("data-authenticated") === "1";

      if (cmd === "login" || cmd === "gate" || cmd === "auth" || cmd === "ctf" || cmd === "portal") {
        if (isLoggedIn) {
          printLine("[+] Session already authenticated. Entering Challenge Arena...", "#22c55e", false);
          setTimeout(() => {
            if (window.BH && window.BH.navigate) window.BH.navigate("/challenges");
            else window.location.href = "/challenges";
          }, 550);
        } else {
          printLine("[+] Stealth gate unlocked. Redirecting to authentication node...", "#22c55e", false);
          setTimeout(() => {
            if (window.BH && window.BH.navigate) window.BH.navigate(gatePath);
            else window.location.href = gatePath;
          }, 550);
        }
      } else if (cmd === "scan") {
        ["[*] scanning tailscale mesh...", "[*] probing defense layers...", "[OK] 0 unauthorized intrusions."].forEach(
          (s, idx) => setTimeout(() => printLine(s, idx === 2 ? "#22c55e" : null, false), idx * 550)
        );
      } else if (cmd === "banner" || cmd === "ascii") {
        printLine(commands[cmd], "#ffffff", true);
      } else if (Object.prototype.hasOwnProperty.call(commands, cmd)) {
        const res = commands[cmd];
        printLine(typeof res === "function" ? res() : res, null, false);
      } else {
        printLine(`Command not found: '${cmd}'. Type 'help'.`, null, false);
      }

      inp.value = "";
      out.scrollTop = out.scrollHeight;
    }

    inp.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        runCmd(inp.value);
      }
    });

    document.querySelectorAll(".term-pill[data-cmd]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        runCmd(btn.getAttribute("data-cmd") || "");
        inp.focus();
      });
    });
  }
})();
