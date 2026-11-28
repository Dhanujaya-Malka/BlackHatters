/**
 * BlackHatters Cybersecurity // Interactive Cyber UI Engine
 * Zero external dependencies, XSS-safe DOM operations, CSP-ready.
 */

(function () {
  "use strict";

  /* ------------------------------------------------------------------------
     1. 3D Interactive Cyber Wireframe Sphere
     ------------------------------------------------------------------------ */
  const canvas = document.getElementById("cyber-canvas");
  if (canvas) {
    const ctx = canvas.getContext("2d");
    let width = 0;
    let height = 0;

    function resize() {
      width = canvas.width = window.innerWidth;
      height = canvas.height = window.innerHeight;
    }
    window.addEventListener("resize", resize);
    resize();

    const POINT_COUNT = 150;
    const points = [];
    const goldenRatio = (1 + Math.sqrt(5)) / 2;

    for (let i = 0; i < POINT_COUNT; i++) {
      const theta = (2 * Math.PI * i) / goldenRatio;
      const phi = Math.acos(1 - (2 * (i + 0.5)) / POINT_COUNT);
      points.push({
        x: Math.cos(theta) * Math.sin(phi),
        y: Math.sin(theta) * Math.sin(phi),
        z: Math.cos(phi),
      });
    }

    let rotX = 0;
    let rotY = 0;
    let targetRotX = 0;
    let targetRotY = 0;

    window.addEventListener("mousemove", (e) => {
      targetRotY = (e.clientX / width - 0.5) * 1.4;
      targetRotX = -(e.clientY / height - 0.5) * 1.4;
    });

    window.addEventListener("scroll", () => {
      const scrollRatio = Math.min(window.scrollY / Math.max(window.innerHeight, 1), 1);
      canvas.style.opacity = String(1 - scrollRatio * 0.72);
    });

    function animate() {
      ctx.clearRect(0, 0, width, height);
      rotY += 0.0028 + (targetRotY - rotY) * 0.02;
      rotX += (targetRotX - rotX) * 0.02;

      const radius = Math.min(width, height) * 0.34;
      const centerX = width > 900 ? width * 0.72 : width * 0.5;
      const centerY = height * 0.52;

      const cosX = Math.cos(rotX);
      const sinX = Math.sin(rotX);
      const cosY = Math.cos(rotY);
      const sinY = Math.sin(rotY);

      const projected = points.map(({ x, y, z }) => {
        const x1 = x * cosY - z * sinY;
        const z1 = z * cosY + x * sinY;
        const y2 = y * cosX - z1 * sinX;
        const z2 = z1 * cosX + y * sinX;
        const p = 600 / (600 - z2 * radius);
        return {
          x: centerX + x1 * radius * p,
          y: centerY + y2 * radius * p,
          z: z2,
          scale: p,
        };
      });

      for (let i = 0; i < projected.length; i++) {
        for (let j = i + 1; j < projected.length; j++) {
          const dx = projected[i].x - projected[j].x;
          const dy = projected[i].y - projected[j].y;
          const dist = Math.sqrt(dx * dx + dy * dy);
          if (dist < 85) {
            const alpha =
              (1 - dist / 85) *
              (((projected[i].z + projected[j].z) / 2 + 1) / 2) *
              0.36;
            ctx.strokeStyle = `rgba(255, 255, 255, ${alpha.toFixed(3)})`;
            ctx.lineWidth = 0.8;
            ctx.beginPath();
            ctx.moveTo(projected[i].x, projected[i].y);
            ctx.lineTo(projected[j].x, projected[j].y);
            ctx.stroke();
          }
        }
      }

      projected.forEach((p) => {
        const opacity = Math.max(0.14, (p.z + 1) / 2);
        ctx.fillStyle = `rgba(255, 255, 255, ${opacity.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(1.2, p.scale * 2.1), 0, Math.PI * 2);
        ctx.fill();
      });

      requestAnimationFrame(animate);
    }

    animate();
  }

  /* ------------------------------------------------------------------------
     2. Mobile Nav Drawer Toggle
     ------------------------------------------------------------------------ */
  const menuToggle = document.getElementById("menu-toggle");
  const navRight = document.getElementById("nav-right");
  if (menuToggle && navRight) {
    menuToggle.addEventListener("click", () => {
      navRight.classList.toggle("open");
    });
  }

  /* ------------------------------------------------------------------------
     3. Scroll Reveal Observer
     ------------------------------------------------------------------------ */
  const reveals = document.querySelectorAll(".reveal");
  if (reveals.length > 0) {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("active");
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12 }
    );
    reveals.forEach((el) => observer.observe(el));
  }

  /* ------------------------------------------------------------------------
     4. Live HUD Clock Telemetry
     ------------------------------------------------------------------------ */
  const clockEl = document.getElementById("hud-clock");
  if (clockEl) {
    function updateClock() {
      const now = new Date();
      clockEl.textContent = now.toISOString().replace("T", " ").slice(0, 19) + " UTC";
    }
    updateClock();
    setInterval(updateClock, 1000);
  }

  /* ------------------------------------------------------------------------
     5. Cyber Text Scramble Effect
     ------------------------------------------------------------------------ */
  const scrambleChars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#$%&*+/<>[]";
  document.querySelectorAll("[data-scramble]").forEach((el) => {
    const original = el.textContent;
    let timer = null;

    function runScramble() {
      let iteration = 0;
      clearInterval(timer);
      timer = setInterval(() => {
        el.textContent = original
          .split("")
          .map((ch, idx) => {
            if (ch === " ") return " ";
            if (idx < iteration) return original[idx];
            return scrambleChars[Math.floor(Math.random() * scrambleChars.length)];
          })
          .join("");
        iteration += 0.6;
        if (iteration >= original.length) {
          clearInterval(timer);
          el.textContent = original;
        }
      }, 28);
    }

    el.addEventListener("mouseenter", runScramble);
  });

  /* ------------------------------------------------------------------------
     6. Interactive CTF Console & ASCII Art Engine
     ------------------------------------------------------------------------ */
  const termOutput = document.getElementById("term-output");
  const termInput = document.getElementById("term-input");

  if (termOutput && termInput) {
    const ASCII_BANNER = [
      " ____  _        _    ____ _  __  _   _    _  _____ _____ _____ ____  ____  ",
      "| __ )| |      / \\  / ___| |/ / | | | |  / \\|_   _|_   _| ____|  _ \\/ ___| ",
      "|  _ \\| |     / _ \\| |   | ' /  | |_| | / _ \\ | |   | | |  _| | |_) \\___ \\ ",
      "| |_) | |___ / ___ \\ |___| . \\  |  _  |/ ___ \\| |   | | | |___|  _ < ___) |",
      "|____/|_____/_/   \\_\\____|_|\\_\\ |_| |_/_/   \\_\\_|   |_| |_____|_| \\_\\____/ ",
      "                   :: UNIVERSITY CYBERSECURITY COLLECTIVE ::                ",
    ].join("\n");

    const ASCII_SKULL_HAT = [
      "           .-------------------------.",
      "         .'  _______________________  '.",
      "        /   /  ###################  \\   \\",
      "   ____/___/___###################___\\___\\____",
      "  '-------------------------------------------'",
      "      \\   [>======]       [======<]   /",
      "       \\     \\  \\   .---.   /  /     /",
      "        \\     '---.       .---'     /",
      "         \\         '-----'         /",
      "          '--[ BLACKHATTERS CTF ]--'",
    ].join("\n");

    const COMMANDS = {
      help: [
        "Available commands:",
        "  help        - Show this command list",
        "  banner      - Display BlackHatters ASCII wordmark",
        "  ascii       - Display cyber fedora emblem ASCII",
        "  whoami      - Identify the collective",
        "  categories  - List active CTF challenge domains",
        "  rules       - View competition rules of engagement",
        "  status      - Inspect platform & network node health",
        "  nmap        - Scan local CTF practice subnet",
        "  clear       - Clear terminal history",
      ].join("\n"),
      banner: ASCII_BANNER,
      ascii: ASCII_SKULL_HAT,
      whoami: "blackhatters_operator // University Offensive & Defensive Security Team.",
      mission: "Break systems ethically. Share knowledge. Defend the digital frontier.",
      categories: [
        "[01] WEB       :: SQLi, XSS, CSRF, SSRF, Auth Bypass",
        "[02] CRYPTO    :: RSA, AES, Hash Collisions, Classic Ciphers",
        "[03] FORENSICS :: PCAP Capture, Memory Dumps, Steganography",
        "[04] NETWORK   :: Protocol Analysis, Recon, Service Enum",
        "[05] MISC      :: OSINT, Log Forensics, Logic Puzzles",
      ].join("\n"),
      rules: [
        "1. Do NOT attack the scoreboard/platform infrastructure.",
        "2. Brute-forcing flags triggers automatic rate-limiting.",
        "3. No flag sharing across competing teams.",
        "4. All activity runs inside the private Tailscale mesh.",
      ].join("\n"),
      status: "[OK] FastAPI Engine: ONLINE | DB Schema: VERIFIED | Tailscale Isolation: ENFORCED",
      nmap: [
        "Starting Nmap 7.95 ( https://nmap.org )",
        "Nmap scan report for ctf.blackhatters.ts.net (100.64.0.10)",
        "PORT     STATE SERVICE       VERSION",
        "8000/tcp open  http          BlackHatters-CTF/1.0 (FastAPI)",
        "5432/tcp filt  postgresql    Isolated internal container",
        "Nmap done: 1 IP address (1 host up) scanned in 0.42 seconds",
      ].join("\n"),
    };

    function appendPromptLine(cmdText) {
      const row = document.createElement("div");
      const promptSpan = document.createElement("span");
      promptSpan.className = "prompt";
      promptSpan.textContent = "root@blackhatters:~$ ";
      const cmdSpan = document.createElement("span");
      cmdSpan.style.color = "#ffffff";
      cmdSpan.textContent = cmdText;
      row.appendChild(promptSpan);
      row.appendChild(cmdSpan);
      const inputRow = termInput.parentElement;
      termOutput.insertBefore(row, inputRow);
    }

    function appendOutputBlock(text, isBanner) {
      const pre = document.createElement("pre");
      pre.style.fontFamily = "inherit";
      pre.style.whiteSpace = "pre-wrap";
      pre.style.wordBreak = "break-word";
      pre.style.margin = "6px 0 14px";
      pre.style.color = isBanner ? "#ffffff" : "#a1a1aa";
      if (isBanner) {
        pre.style.fontSize = "0.72rem";
        pre.style.lineHeight = "1.15";
        pre.style.overflowX = "auto";
        pre.style.whiteSpace = "pre";
      }
      pre.textContent = text;
      const inputRow = termInput.parentElement;
      termOutput.insertBefore(pre, inputRow);
    }

    function executeCommand(rawCmd) {
      const cmd = rawCmd.trim();
      const lower = cmd.toLowerCase();
      const inputRow = termInput.parentElement;

      if (!cmd) return;

      if (lower === "clear") {
        Array.from(termOutput.children).forEach((child) => {
          if (child !== inputRow) child.remove();
        });
        termInput.value = "";
        termInput.focus();
        return;
      }

      appendPromptLine(cmd);

      if (Object.prototype.hasOwnProperty.call(COMMANDS, lower)) {
        appendOutputBlock(COMMANDS[lower], lower === "banner" || lower === "ascii");
      } else {
        appendOutputBlock(`bash: ${cmd}: command not found. Type 'help' for commands.`, false);
      }

      termInput.value = "";
      termOutput.scrollTop = termOutput.scrollHeight;
    }

    termInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        executeCommand(termInput.value);
      }
    });

    document.querySelectorAll(".term-pill[data-cmd]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        executeCommand(btn.getAttribute("data-cmd") || "");
        termInput.focus();
      });
    });
  }
})();
