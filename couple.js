/*
 * Animated couple ASCII portrait
 * ------------------------------
 * Each person in the photo is cut out (by a hand-traced outline), turned into ASCII
 * characters once, and kept as its own pre-drawn layer. Every frame we only move and
 * tilt those two layers, draw the hugging arms as a few dozen characters, and float
 * some hearts: cheap enough for phones, and the characters never break apart.
 *
 * Plain JavaScript, no libraries. MIT licensed, like the rest of this project.
 */
(() => {
  "use strict";

  // ---------- The photo and the two people in it ----------
  const PHOTO_W = 812, PHOTO_H = 709;   // all coordinates below are in photo pixels

  // Hand-traced outlines of each person (photo pixels).
  const HER = [[200,215],[230,190],[265,180],[305,190],[335,220],[350,270],[355,330],[362,400],
    [368,470],[366,709],[70,709],[66,600],[64,500],[78,440],[110,420],[150,405],[175,360],
    [185,300],[190,250]];
  const HIM = [[450,150],[460,115],[500,97],[560,97],[595,120],[605,160],[600,210],[595,255],
    [585,290],[620,305],[690,325],[730,355],[752,420],[765,520],[772,709],[342,709],[350,560],
    [358,440],[372,370],[400,335],[455,310],[470,290],[455,260],[443,220],[442,180]];

  // Where each person pivots when leaning (between the feet), and the hug arm paths.
  const people = {
    her: { poly: HER, pivot: [220, 709], apart: -70, close: 6,  lean: 0.075 },
    him: { poly: HIM, pivot: [560, 709], apart: 70,  close: -6, lean: -0.07 },
  };
  // Arms: start on one person (their own frame), end on the other, bent through `mid`.
  const ARMS = [
    // Her right arm reaches across to his back.
    { from: "her", start: [352, 505], to: "him", end: [712, 560], mid: [540, 610],
      colors: (u) => (u < 0.22 ? "#2aa3b3" : "#d9a283"), hand: "#e0aa8a" },
    // His left arm wraps over her shoulders.
    { from: "him", start: [395, 360], to: "her", end: [112, 432], mid: [250, 292],
      colors: (u, i) => (hash(i, 7) < 0.14 ? ["#e86b8a", "#7fb48a", "#d9a35a"][i % 3] : "#efe6d6"),
      hand: "#c9906c" },
  ];

  // The world: the photo plus room on the sides (they start apart) and above (hearts).
  const PAD_X = 110, PAD_TOP = 170, PAD_BOTTOM = 8;
  const WORLD_W = PHOTO_W + PAD_X * 2, WORLD_H = PHOTO_H + PAD_TOP + PAD_BOTTOM;

  // Light → dense. Every cell inside a person shows a character, so even dark hair reads.
  const RAMP = ".,:;-~=+*o%#@";
  const FONT = "ui-monospace, 'Cascadia Mono', Menlo, Consolas, 'Courier New', monospace";
  const HEART_GLYPHS = ["<3", "♥", ".::.", "* ♥ *", "♥", "<3", "♥"];
  const HEART_COLORS = ["#ff6b9a", "#ff3b5c", "#ffb3c7", "#ff8fab", "#ff4f7b"];

  // ---------- Animation timeline (seconds) ----------
  const LOOP = 10.5;
  const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  function targetPose(t) {
    return {
      close: smooth(1.0, 3.2, t) * (1 - smooth(8.4, 9.9, t)),   // walk towards each other
      lean:  smooth(2.7, 4.2, t) * (1 - smooth(7.8, 8.9, t)),   // tilt in
      arms:  smooth(3.8, 5.3, t) * (1 - smooth(7.1, 8.2, t)),   // arms wrap around
      hearts: t > 5.0 && t < 7.6,                                // hold: hearts rise
    };
  }

  // ---------- Helpers ----------
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  function hash(a, b) { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); }
  function inPoly(x, y, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i], [xj, yj] = poly[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  function edgeDist(x, y, poly) {
    let best = Infinity;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [ax, ay] = poly[j], [bx, by] = poly[i];
      const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy || 1;
      const k = clamp(((x - ax) * dx + (y - ay) * dy) / L, 0, 1);
      best = Math.min(best, Math.hypot(ax + dx * k - x, ay + dy * k - y));
    }
    return best;
  }

  // ---------- Setup ----------
  const canvas = document.getElementById("couple");
  const ctx = canvas.getContext("2d");
  const hugBtn = document.getElementById("hugBtn");
  const playBtn = document.getElementById("playBtn");
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

  let image = null;
  let scale = 1, dpr = 1;             // world → CSS pixels, and device pixel ratio
  let cellW = 4, cellH = 6;           // one character, in photo pixels
  const sprites = { her: null, him: null };

  let auto = !reduceMotion;           // looping on its own
  let oneShot = false;                // a "Hug" press while paused: play one hug, then rest
  let t = 0;                          // position in the timeline
  const pose = { close: 0, lean: 0, arms: 0 };
  const hearts = [];
  let heartTimer = 0;
  let last = performance.now();

  // Turn one person into ASCII characters, drawn once onto their own transparent layer.
  function buildSprites(px, cols, rows) {
    const lum = new Float32Array(cols * rows);
    for (let i = 0; i < cols * rows; i++) {
      lum[i] = (0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]) / 255;
    }
    const at = (c, r) => lum[clamp(r, 0, rows - 1) * cols + clamp(c, 0, cols - 1)];
    const k = scale * dpr;            // photo pixels → layer pixels

    for (const name of ["her", "him"]) {
      const poly = people[name].poly;
      const layer = document.createElement("canvas");
      layer.width = Math.ceil(PHOTO_W * k); layer.height = Math.ceil(PHOTO_H * k);
      const g = layer.getContext("2d");
      g.setTransform(k, 0, 0, k, 0, 0);
      g.textAlign = "center"; g.textBaseline = "middle";
      g.font = `bold ${cellH * 1.08}px ${FONT}`;

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const x = (c + 0.5) * cellW, y = (r + 0.5) * cellH;
          if (!inPoly(x, y, poly)) continue;
          const i = r * cols + c;
          const R = px[i * 4], G = px[i * 4 + 1], B = px[i * 4 + 2];
          const mx = Math.max(R, G, B), mn = Math.min(R, G, B), sat = mx ? (mx - mn) / mx : 0;
          // The traced outline is a little generous: drop pale wall right at its edge.
          if (lum[i] > 0.7 && sat < 0.13 && edgeDist(x, y, poly) < 16) continue;

          // Local contrast so faces, glasses, jewellery and embroidery pop.
          let mean = 0;
          for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) mean += at(c + dx, r + dy);
          const L = clamp(lum[i] + (lum[i] - mean / 9) * 1.7, 0, 1);
          const ch = RAMP[Math.round(L * (RAMP.length - 1))];

          // Dark areas (hair, glasses) get lifted so they stay visible on the dark page.
          const f = L < 0.3 ? 1.9 : 1.12, add = L < 0.3 ? 26 : 14;
          g.fillStyle = `rgb(${Math.min(255, R * f + add) | 0},${Math.min(255, G * f + add) | 0},${Math.min(255, B * f + add) | 0})`;
          g.fillText(ch, x, y);
        }
      }
      sprites[name] = layer;
    }
  }

  function layout() {
    if (!image) return;
    const W = canvas.parentElement.clientWidth;
    const maxH = window.innerHeight * 0.74;
    scale = Math.min(W / WORLD_W, maxH / WORLD_H);
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = Math.round(WORLD_W * scale), cssH = Math.round(WORLD_H * scale);
    canvas.style.width = cssW + "px"; canvas.style.height = cssH + "px";
    canvas.width = Math.round(cssW * dpr); canvas.height = Math.round(cssH * dpr);

    // Character size: about 6.5 CSS px tall, a bit chunkier on small screens.
    const rows = clamp(Math.round((PHOTO_H * scale) / (cssW < 520 ? 5.6 : 6.5)), 60, 130);
    const cols = Math.round((rows * (PHOTO_W / PHOTO_H)) / 0.6);
    cellW = PHOTO_W / cols; cellH = PHOTO_H / rows;

    const sample = document.createElement("canvas");
    sample.width = cols; sample.height = rows;
    const sg = sample.getContext("2d", { willReadFrequently: true });
    sg.drawImage(image, 0, 0, cols, rows);
    buildSprites(sg.getImageData(0, 0, cols, rows).data, cols, rows);
  }

  // A person's placement right now: sideways offset and lean angle.
  function placement(name) {
    const p = people[name];
    const dx = p.apart + (p.close - p.apart) * pose.close;
    const breathe = Math.sin(performance.now() / 1000 * 1.6 + (name === "her" ? 0 : 1.3)) * 0.004;
    return { dx, angle: p.lean * pose.lean + breathe, pivot: p.pivot };
  }
  // A point in a person's own photo coordinates → where it is on the stage now.
  function toWorld(pt, pl) {
    const [px, py] = pl.pivot, cos = Math.cos(pl.angle), sin = Math.sin(pl.angle);
    const x = pt[0] - px, y = pt[1] - py;
    return [px + x * cos - y * sin + pl.dx, py + x * sin + y * cos];
  }

  function drawPerson(name) {
    const pl = placement(name);
    ctx.save();
    ctx.translate(pl.pivot[0] + pl.dx, pl.pivot[1]);
    ctx.rotate(pl.angle);
    ctx.translate(-pl.pivot[0], -pl.pivot[1]);
    ctx.drawImage(sprites[name], 0, 0, PHOTO_W, PHOTO_H);
    ctx.restore();
  }

  // An arm: characters laid along a curve from shoulder to the partner's back.
  function drawArm(arm) {
    if (pose.arms < 0.02) return;
    const from = placement(arm.from), to = placement(arm.to);
    const a = toWorld(arm.start, from);
    const b = toWorld(arm.end, to);
    const ctrl = [arm.mid[0] + (from.dx + to.dx) / 2, arm.mid[1]];   // the elbow bend follows them
    const P = (u) => [
      (1 - u) * (1 - u) * a[0] + 2 * (1 - u) * u * ctrl[0] + u * u * b[0],
      (1 - u) * (1 - u) * a[1] + 2 * (1 - u) * u * ctrl[1] + u * u * b[1],
    ];
    // Walk along the curve in steps of about one character width.
    const reach = pose.arms;
    const steps = [];
    let prev = P(0), acc = 0;
    for (let s = 1; s <= 160; s++) {
      const u = (s / 160) * reach, q = P(u);
      acc += Math.hypot(q[0] - prev[0], q[1] - prev[1]);
      if (acc >= cellW * 0.95) { steps.push({ u, q, d: [q[0] - prev[0], q[1] - prev[1]] }); acc = 0; }
      prev = q;
    }
    if (!steps.length) return;
    const thick = cellH * 0.82;
    // A dark band under the arm so it reads clearly on top of the busy clothing.
    ctx.save();
    ctx.lineCap = "round"; ctx.lineJoin = "round";
    ctx.strokeStyle = `rgba(8, 4, 8, ${0.82 * smooth(0, 0.25, reach)})`;
    ctx.lineWidth = thick * 4.6;
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    for (const s of steps) ctx.lineTo(s.q[0], s.q[1]);
    ctx.stroke();
    ctx.restore();
    ctx.font = `bold ${cellH * 1.12}px ${FONT}`;
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    steps.forEach((s, i) => {
      const len = Math.hypot(s.d[0], s.d[1]) || 1;
      const nx = -s.d[1] / len, ny = s.d[0] / len;
      const ang = Math.atan2(s.d[1], s.d[0]);
      const deg = ((ang * 180) / Math.PI + 180) % 180;
      const edge = deg < 22 || deg > 158 ? "-" : deg < 68 ? "\\" : deg < 112 ? "|" : "/";
      ctx.fillStyle = arm.colors(s.u, i);
      // Four characters across the arm (edges + filled middle); the wrist is two wide.
      const across = s.u / reach > 0.85 ? [-0.5, 0.5] : [-1.5, -0.5, 0.5, 1.5];
      for (const o of across) {
        const ch = Math.abs(o) > 1 ? edge : (i + (o > 0 ? 1 : 0)) % 2 ? "%" : "#";
        ctx.fillText(ch, s.q[0] + nx * thick * o, s.q[1] + ny * thick * o);
      }
    });
    // The hand.
    if (reach > 0.6 && steps.length) {
      const end = steps[steps.length - 1].q;
      ctx.fillStyle = arm.hand;
      ctx.globalAlpha = smooth(0.6, 0.9, reach);
      ctx.fillText("@", end[0], end[1]);
      ctx.fillText("%", end[0] + cellW * 0.9, end[1] + cellH * 0.3);
      ctx.fillText("o", end[0] + cellW * 0.4, end[1] + cellH);
      ctx.globalAlpha = 1;
    }
  }

  function spawnHeart() {
    const her = toWorld([265, 185], placement("her")), him = toWorld([525, 100], placement("him"));
    const cx = (her[0] + him[0]) / 2;
    hearts.push({
      x: cx + (Math.random() - 0.5) * 300,
      y: Math.min(her[1], him[1]) - 10 - Math.random() * 40,
      vy: 38 + Math.random() * 30,
      sway: Math.random() * 6.28,
      size: 14 + Math.random() * 16,
      glyph: HEART_GLYPHS[(Math.random() * HEART_GLYPHS.length) | 0],
      color: HEART_COLORS[(Math.random() * HEART_COLORS.length) | 0],
      life: 0, max: 2.4 + Math.random() * 1.4,
    });
  }

  function drawHearts(dt) {
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    for (let i = hearts.length - 1; i >= 0; i--) {
      const h = hearts[i];
      h.life += dt;
      if (h.life > h.max) { hearts.splice(i, 1); continue; }
      h.y -= h.vy * dt;
      const k = h.life / h.max;
      const alpha = smooth(0, 0.15, k) * (1 - smooth(0.55, 1, k));
      ctx.globalAlpha = alpha;
      ctx.fillStyle = h.color;
      ctx.shadowColor = h.color; ctx.shadowBlur = 10;
      ctx.font = `bold ${h.size * (0.8 + 0.3 * smooth(0, 0.3, k))}px ${FONT}`;
      ctx.fillText(h.glyph, h.x + Math.sin(h.life * 2.2 + h.sway) * 10, h.y);
    }
    ctx.shadowBlur = 0; ctx.globalAlpha = 1;
  }

  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;

    if (auto || oneShot) {
      t += dt;
      if (t >= LOOP) {
        t -= LOOP;
        if (!auto) { oneShot = false; t = 0; }
      }
    }
    // Ease the pose toward the timeline so a button press never makes them jump.
    const target = targetPose(t);
    const ease = 1 - Math.exp(-dt * 7);
    pose.close += (target.close - pose.close) * ease;
    pose.lean += (target.lean - pose.lean) * ease;
    pose.arms += (target.arms - pose.arms) * ease;
    if (target.hearts && (auto || oneShot)) {
      heartTimer -= dt;
      if (heartTimer <= 0) { spawnHeart(); heartTimer = 0.13 + Math.random() * 0.12; }
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (sprites.her) {
      const s = scale * dpr;
      ctx.setTransform(s, 0, 0, s, PAD_X * s, PAD_TOP * s);   // photo coordinates from here on

      // A soft pink glow that warms up as they hug.
      const glow = ctx.createRadialGradient(440, 380, 20, 440, 380, 470);
      glow.addColorStop(0, `rgba(255, 90, 140, ${0.06 + 0.16 * pose.arms})`);
      glow.addColorStop(1, "rgba(255, 90, 140, 0)");
      ctx.fillStyle = glow;
      ctx.fillRect(-PAD_X, -PAD_TOP, WORLD_W, WORLD_H);

      drawPerson("her");
      drawPerson("him");
      drawArm(ARMS[0]);   // her arm around his back
      drawArm(ARMS[1]);   // his arm over her shoulders
      drawHearts(dt);
    }
    requestAnimationFrame(frame);
  }

  // ---------- Buttons ----------
  function updatePlayButton() {
    playBtn.textContent = auto ? "Pause Animation" : "Play Animation";
    playBtn.setAttribute("aria-pressed", String(auto));
  }
  playBtn.addEventListener("click", () => { auto = !auto; oneShot = false; updatePlayButton(); });
  hugBtn.addEventListener("click", () => {
    // Already hugging? Stay in it a little longer. Otherwise start walking in now.
    if (t >= 3.8 && t <= 7.0) t = Math.min(t, 5.2);
    else t = 1.0;
    if (!auto) oneShot = true;
  });
  updatePlayButton();

  // ---------- Start ----------
  let resizeTimer = 0;
  window.addEventListener("resize", () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(layout, 150); });

  image = new Image();
  image.onload = () => { layout(); requestAnimationFrame(frame); };
  image.src = window.COUPLE_SRC || "couple.jpg";
})();
