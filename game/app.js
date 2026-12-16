(function () {
  "use strict";
  const R = window.TurboRace;
  const canvas = document.getElementById("game");
  const ctx = canvas.getContext("2d");
  const overlay = document.getElementById("overlay");
  const overlayCard = document.getElementById("overlay-card");
  const startButton = document.getElementById("start-button");
  const restartButton = document.getElementById("restart-button");
  const statusEl = document.getElementById("race-status");

  const DRAW_DISTANCE = 170;
  const CAMERA_HEIGHT = 1240;
  const CAMERA_BACK = 1280;          // how far behind the snail the camera sits
  const FOG = 5;

  let W = 0, H = 0, DPR = 1;
  let state = R.createRace();
  let skyShift = 0, hillShift = 0, shake = 0, clock = 0;
  const particles = [];
  const active = new Set();

  const clamp = R.clamp, lerp = R.lerp;
  const input = () => ({
    left: [...active].some((x) => x.endsWith(":left")),
    right: [...active].some((x) => x.endsWith(":right")),
    drift: [...active].some((x) => x.endsWith(":drift")),
  });
  const cameraDepth = () => (W / H < 0.85 ? 0.58 : W / H < 1.25 ? 0.72 : 0.86);

  function resize() {
    DPR = Math.min(2, window.devicePixelRatio || 1);
    W = window.innerWidth; H = window.innerHeight;
    canvas.width = Math.round(W * DPR); canvas.height = Math.round(H * DPR);
    canvas.style.width = W + "px"; canvas.style.height = H + "px";
  }
  window.addEventListener("resize", resize);
  resize();

  /* ---------------- small canvas helpers ---------------- */
  function poly(points, fill) {
    ctx.fillStyle = fill; ctx.beginPath();
    ctx.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
    ctx.closePath(); ctx.fill();
  }
  function ellipse(x, y, rx, ry, fill, rot) {
    ctx.fillStyle = fill; ctx.beginPath();
    ctx.ellipse(x, y, Math.max(0.1, rx), Math.max(0.1, ry), rot || 0, 0, Math.PI * 2); ctx.fill();
  }
  function circle(x, y, r, fill) { ellipse(x, y, r, r, fill); }
  function roundRect(x, y, w, h, r, fill) {
    ctx.fillStyle = fill; ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fill();
  }
  function text(str, x, y, size, fill, align, weight) {
    ctx.font = `${weight || 800} ${size}px system-ui, "PingFang SC", "Microsoft YaHei", sans-serif`;
    ctx.textAlign = align || "center"; ctx.textBaseline = "middle";
    ctx.lineWidth = Math.max(2, size / 7); ctx.strokeStyle = "rgba(10,35,22,.55)";
    ctx.strokeText(str, x, y); ctx.fillStyle = fill; ctx.fillText(str, x, y);
  }

  /* ---------------- background ---------------- */
  function drawBackground() {
    const horizon = H * 0.52;
    const sky = ctx.createLinearGradient(0, 0, 0, horizon * 1.15);
    sky.addColorStop(0, "#2f7fc9"); sky.addColorStop(0.55, "#79bde8");
    sky.addColorStop(1, "#d8f0e2");
    ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);

    // sun with a soft halo
    const sx = W * 0.82 - (skyShift * 0.15 % W), sy = H * 0.14;
    const halo = ctx.createRadialGradient(sx, sy, 4, sx, sy, H * 0.22);
    halo.addColorStop(0, "rgba(255,236,160,.95)"); halo.addColorStop(1, "rgba(255,236,160,0)");
    ctx.fillStyle = halo; ctx.fillRect(sx - H * 0.22, sy - H * 0.22, H * 0.44, H * 0.44);
    circle(sx, sy, H * 0.045, "#ffdf6b");

    // clouds (slow parallax)
    ctx.fillStyle = "rgba(255,255,255,.92)";
    for (let i = 0; i < 9; i++) {
      const span = W + 520;
      let cx = ((i * 397 + 120 - skyShift * 0.35) % span + span) % span - 260;
      const cy = H * (0.06 + (i % 4) * 0.055), s = Math.min(W,H) * (0.02 + (i % 3) * 0.008);
      ellipse(cx, cy, s * 2.6, s, "rgba(255,255,255,.92)");
      ellipse(cx - s * 1.4, cy + s * 0.25, s * 1.6, s * 0.8, "rgba(255,255,255,.92)");
      ellipse(cx + s * 1.5, cy + s * 0.2, s * 1.8, s * 0.85, "rgba(255,255,255,.92)");
    }

    // far hills, then a nearer hedge line with garden trees
    const ridge = (base, amp, shift, color, step) => {
      ctx.fillStyle = color; ctx.beginPath(); ctx.moveTo(-40, H);
      for (let x = -40; x <= W + step; x += step) {
        const t = (x + shift) / step;
        const y = base - Math.abs(Math.sin(t * 1.7)) * amp - Math.sin(t * 0.53) * amp * 0.45;
        ctx.lineTo(x, y);
      }
      ctx.lineTo(W + 40, H); ctx.closePath(); ctx.fill();
    };
    ridge(horizon + H * 0.02, H * 0.13, hillShift * 0.5, "#5d9b78", 90);
    ridge(horizon + H * 0.07, H * 0.075, hillShift, "#39754d", 64);
    for (let i = 0; i < 26; i++) {
      const span = W + 240;
      let x = ((i * 173 + 40 - hillShift * 1.6) % span + span) % span - 120;
      const s = H * (0.035 + (i % 5) * 0.009), y = horizon + H * 0.075;
      ctx.fillStyle = "#5a4030"; ctx.fillRect(x - s * 0.07, y - s * 0.8, s * 0.14, s * 0.8);
      circle(x, y - s * 1.25, s * 0.72, i % 3 ? "#2c6b42" : "#357a4a");
      circle(x - s * 0.55, y - s * 0.9, s * 0.5, "#2c6b42");
      circle(x + s * 0.55, y - s * 0.95, s * 0.52, "#31734a");
    }
    ctx.fillStyle = "#69a84f"; ctx.fillRect(0, horizon + H * 0.07, W, H);
  }

  /* ---------------- road ---------------- */
  function project(worldY, worldZ, cameraX, cameraY, cameraZ) {
    const cz = worldZ - cameraZ;
    const scale = cameraDepth() / Math.max(1, cz);
    return {
      scale, cz,
      x: W / 2 + scale * (0 - cameraX) * W / 2,
      y: H / 2 - scale * (worldY - cameraY) * H / 2,
      w: scale * R.ROAD_WIDTH * W / 2,
    };
  }

  const GRASS = ["#6fae52", "#65a34a"];
  const ROAD = ["#4a4f57", "#454a52"];
  const RUMBLE = ["#e8e3d5", "#c93b32"];

  function strip(p1, p2, offset1, width1, offset2, width2, fill) {
    poly([
      [p1.x + (offset1 - width1) * p1.w, p1.y], [p1.x + (offset1 + width1) * p1.w, p1.y],
      [p2.x + (offset2 + width2) * p2.w, p2.y], [p2.x + (offset2 - width2) * p2.w, p2.y],
    ], fill);
  }

  function drawShortcut(seg, p1, p2) {
    // Drawn after the road pass: a raised bridge would otherwise be
    // painted over by the grass bands of the segments behind it.
    if (seg.shortcut) {
      const next = R.SEGMENTS[seg.index + 1];
      const sc2 = (next && next.shortcut) || seg.shortcut;
      const lift = seg.shortcut.core ? 0.06 : 0.02;
      const q1 = { ...p1, y: p1.y - lift * p1.w }, q2 = { ...p2, y: p2.y - lift * p2.w };
      strip(q1, q2, seg.shortcut.center, seg.shortcut.width + 0.07, sc2.center, sc2.width + 0.07, "#6d4a26");
      strip(q1, q2, seg.shortcut.center, seg.shortcut.width, sc2.center, sc2.width,
        seg.index % 2 ? "#b07c3e" : "#c08a48");
      if (seg.index % 2 === 0)   // plank seams
        strip(q1, q2, seg.shortcut.center, seg.shortcut.width, seg.shortcut.center, seg.shortcut.width, "rgba(80,50,20,.35)");
      for (const side of [-1, 1])   // rope rails
        strip({ ...q1, y: q1.y - 0.16 * q1.w }, { ...q2, y: q2.y - 0.16 * q2.w },
          seg.shortcut.center + side * (seg.shortcut.width + 0.05), 0.018,
          sc2.center + side * (sc2.width + 0.05), 0.018, "#e6d3a3");
    }

  }

  function drawSegment(seg, p1, p2) {
    ctx.fillStyle = GRASS[seg.band];
    ctx.fillRect(0, p2.y, W, Math.max(1, p1.y - p2.y));

    strip(p1, p2, 0, 1.14, 0, 1.14, RUMBLE[seg.band]);
    strip(p1, p2, 0, 1, 0, 1, ROAD[seg.band]);
    // asphalt sheen down the middle
    strip(p1, p2, 0, 0.72, 0, 0.72, "rgba(255,255,255,.045)");
    if (seg.band === 0) {
      for (const lane of [-0.34, 0.34]) strip(p1, p2, lane, 0.016, lane, 0.016, "#f3ead0");
    }
    strip(p1, p2, -0.985, 0.015, -0.985, 0.015, "#f7f2df");
    strip(p1, p2, 0.985, 0.015, 0.985, 0.015, "#f7f2df");

    if (seg.boost) {
      const b = seg.boost;
      const pulse = 0.75 + Math.sin(clock * 9 - b.row * 0.9) * 0.25;
      strip(p1, p2, b.lane, b.width, b.lane, b.width, `rgba(24,190,105,${0.55 + pulse * 0.3})`);
      if (b.row % 2 === 0) {   // chevron
        const cx1 = p1.x + b.lane * p1.w, cx2 = p2.x + b.lane * p2.w;
        poly([[cx1 - b.width * 0.7 * p1.w, p1.y], [cx2, p2.y], [cx1 + b.width * 0.7 * p1.w, p1.y],
              [cx1, p1.y - (p1.y - p2.y) * 0.45]], "#d9ffe9");
      }
    }
    if (seg.start || seg.finish) {
      const cells = 10;
      for (let i = 0; i < cells; i++) {
        const o = -1 + (i + 0.5) * (2 / cells);
        strip(p1, p2, o, 1 / cells, o, 1 / cells, (i + seg.index) % 2 ? "#17191c" : "#f6f3e8");
      }
    }
  }

  /* ---------------- scenery sprites ---------------- */
  function drawSprite(sprite, p, clipY) {
    const unit = p.scale * W / 2;                 // px per world unit (x)
    const unitY = p.scale * H / 2;
    const x = p.x + sprite.offset * p.w;
    const y = p.y;
    if (y < clipY - 4 && sprite.kind !== "gantry") return;
    const s = sprite.scale;
    const save = () => { ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, Math.max(clipY, y) + 2); ctx.clip(); };

    if (sprite.kind === "gantry") {
      const h = 1950 * unitY, w = p.w * 1.22, post = Math.max(2, 90 * unit);
      ctx.fillStyle = "#374151";
      ctx.fillRect(x - w - post / 2, y - h, post, h);
      ctx.fillRect(x + w - post / 2, y - h, post, h);
      const bh = h * 0.24;
      roundRect(x - w - post, y - h - bh * 0.4, (w + post) * 2, bh, bh * 0.25,
        sprite.tint ? "#176b45" : "#17251c");
      const cells = 16;
      for (let i = 0; i < cells; i++)
        ctx.fillStyle = i % 2 ? "#f6f3e8" : "#17191c",
        ctx.fillRect(x - w + i * (2 * w / cells), y - h - bh * 0.4, 2 * w / cells, bh * 0.28);
      if (bh > 14) text(sprite.tint ? "极速蜗牛" : "终 点", x, y - h + bh * 0.28, bh * 0.52, "#fff");
      return;
    }
    if (sprite.kind === "post") {
      const h = 330 * unitY, w = Math.max(1.5, 60 * unit);
      ctx.fillStyle = "#f0e6cf"; ctx.fillRect(x - w / 2, y - h, w, h);
      ctx.fillStyle = "#c93b32"; ctx.fillRect(x - w / 2, y - h, w, h * 0.3);
      return;
    }
    if (sprite.kind === "sign") {
      const h = 980 * unitY, w = 1250 * unit;
      if (w < 8) return;
      ctx.fillStyle = "#6d4a26"; ctx.fillRect(x - Math.max(2, 45 * unit) / 2, y - h * 0.72, Math.max(2, 45 * unit), h * 0.72);
      roundRect(x - w / 2, y - h, w, h * 0.42, h * 0.07, "#ffcf4d");
      ctx.lineWidth = Math.max(1.5, h * 0.035); ctx.strokeStyle = "#7a4a08";
      ctx.beginPath(); ctx.roundRect(x - w / 2, y - h, w, h * 0.42, h * 0.07); ctx.stroke();
      if (h > 22) text(sprite.text, x, y - h * 0.79, h * 0.24, "#4a2c04");
      return;
    }
    save();
    if (sprite.kind === "tree") {
      const h = 2700 * s * unitY, w = 1500 * s * unit;
      ellipse(x, y, w * 0.42, h * 0.035, "rgba(20,50,25,.28)");
      ctx.fillStyle = "#6b4a2f";
      poly([[x - w * 0.07, y], [x + w * 0.07, y], [x + w * 0.035, y - h * 0.52], [x - w * 0.035, y - h * 0.52]], "#6b4a2f");
      const greens = [["#256b3c", "#2f7d47", "#3b9155"], ["#2c6b42", "#37854f", "#46a05e"],
                      ["#1f6136", "#2a7442", "#358a4e"], ["#3a7a35", "#478c3e", "#57a34b"]][sprite.tint];
      circle(x, y - h * 0.74, w * 0.46, greens[0]);
      circle(x - w * 0.34, y - h * 0.58, w * 0.34, greens[0]);
      circle(x + w * 0.34, y - h * 0.6, w * 0.35, greens[1]);
      circle(x - w * 0.1, y - h * 0.82, w * 0.36, greens[1]);
      circle(x - w * 0.18, y - h * 0.86, w * 0.22, greens[2]);
      if (sprite.tint === 3) for (let i = 0; i < 7; i++)
        circle(x + Math.sin(i * 2.4) * w * 0.36, y - h * (0.58 + (i % 3) * 0.13), Math.max(1.5, w * 0.045), "#e8533f");
    } else if (sprite.kind === "mushroom") {
      const h = 700 * s * unitY, w = 700 * s * unit;
      ellipse(x, y, w * 0.4, h * 0.06, "rgba(20,50,25,.25)");
      poly([[x - w * 0.16, y], [x + w * 0.16, y], [x + w * 0.11, y - h * 0.55], [x - w * 0.11, y - h * 0.55]], "#f3e6cf");
      ctx.fillStyle = sprite.tint % 2 ? "#d94f3d" : "#c93b5e";
      ctx.beginPath(); ctx.ellipse(x, y - h * 0.52, w * 0.5, h * 0.42, 0, Math.PI, 0); ctx.fill();
      for (const [dx, dy, r] of [[-0.24, 0.72, 0.09], [0.05, 0.86, 0.11], [0.28, 0.68, 0.08], [-0.02, 0.64, 0.07]])
        ellipse(x + dx * w, y - h * dy, r * w, r * h * 0.7, "#fff4e0");
    } else if (sprite.kind === "flower") {
      const h = 620 * s * unitY, w = 620 * s * unit;
      const colors = ["#ef6fae", "#ffcf4d", "#f6f3e8", "#9b5de5"];
      for (let i = -1; i <= 1; i++) {
        const fx = x + i * w * 0.34, fy = y - h * (0.78 + (i === 0 ? 0.22 : 0));
        ctx.strokeStyle = "#2f7d47"; ctx.lineWidth = Math.max(1.5, w * 0.035);
        ctx.beginPath(); ctx.moveTo(x + i * w * 0.12, y); ctx.quadraticCurveTo(fx, y - h * 0.4, fx, fy); ctx.stroke();
        for (let pI = 0; pI < 6; pI++) {
          const a = pI / 6 * Math.PI * 2;
          ellipse(fx + Math.cos(a) * w * 0.15, fy + Math.sin(a) * h * 0.13, w * 0.13, h * 0.09,
            colors[(sprite.tint + i + 1) % 4], a);
        }
        circle(fx, fy, w * 0.1, "#f2a71b");
      }
    } else if (sprite.kind === "bush") {
      const h = 780 * s * unitY, w = 1150 * s * unit;
      ellipse(x, y, w * 0.46, h * 0.07, "rgba(20,50,25,.25)");
      circle(x - w * 0.26, y - h * 0.38, w * 0.3, "#2c6b42");
      circle(x + w * 0.24, y - h * 0.42, w * 0.32, "#31734a");
      circle(x, y - h * 0.58, w * 0.34, "#37854f");
      circle(x - w * 0.1, y - h * 0.66, w * 0.18, "#46a05e");
    } else if (sprite.kind === "pot") {
      const h = 820 * s * unitY, w = 720 * s * unit;
      poly([[x - w * 0.34, y], [x + w * 0.34, y], [x + w * 0.46, y - h * 0.52], [x - w * 0.46, y - h * 0.52]], "#c4653a");
      ctx.fillStyle = "#a94f2a"; ctx.fillRect(x - w * 0.5, y - h * 0.62, w, h * 0.12);
      circle(x, y - h * 0.82, w * 0.34, "#31734a");
      circle(x - w * 0.24, y - h * 0.72, w * 0.22, "#37854f");
      circle(x + w * 0.24, y - h * 0.74, w * 0.22, "#2c6b42");
    } else {  // rock
      const h = 520 * s * unitY, w = 820 * s * unit;
      ellipse(x, y, w * 0.46, h * 0.09, "rgba(20,50,25,.25)");
      poly([[x - w * 0.48, y], [x - w * 0.34, y - h * 0.72], [x - w * 0.05, y - h],
            [x + w * 0.3, y - h * 0.8], [x + w * 0.48, y]], "#8d949c");
      poly([[x - w * 0.05, y - h], [x + w * 0.3, y - h * 0.8], [x + w * 0.1, y - h * 0.35],
            [x - w * 0.12, y - h * 0.4]], "#a7adb5");
    }
    ctx.restore();
  }

  /* ---------------- the snail ---------------- */
  function drawSnail(x, y, size, o) {
    // size = shell diameter-ish in px; (x, y) is the contact patch.
    const u = size / 100;
    const lean = (o.lean || 0), bob = o.bob || 0;
    ctx.save();
    ctx.translate(x, y);
    ellipse(0, 2 * u, 62 * u, 10 * u, "rgba(12,30,18,.35)");
    if (o.trail) {   // glossy slime trail streaming behind
      const g = ctx.createLinearGradient(0, 0, 0, 90 * u);
      g.addColorStop(0, "rgba(190,240,220,.75)"); g.addColorStop(1, "rgba(190,240,220,0)");
      ctx.fillStyle = g; ctx.beginPath();
      ctx.moveTo(-30 * u, 0); ctx.quadraticCurveTo(-34 * u, 50 * u, -16 * u, 96 * u);
      ctx.lineTo(22 * u, 96 * u); ctx.quadraticCurveTo(36 * u, 46 * u, 32 * u, 0);
      ctx.closePath(); ctx.fill();
    }
    ctx.rotate(lean * 0.16);
    ctx.transform(1, 0, -(o.yaw || 0) * 0.22, 1, 0, bob * u);

    const body = o.body || "#f4c95d", bodyDark = o.bodyDark || "#d9a83c";
    // foot / skirt
    ctx.fillStyle = bodyDark; ctx.beginPath();
    ctx.moveTo(-58 * u, 0);
    ctx.quadraticCurveTo(-62 * u, -16 * u, -38 * u, -20 * u);
    ctx.quadraticCurveTo(0, -27 * u, 40 * u, -20 * u);
    ctx.quadraticCurveTo(64 * u, -15 * u, 58 * u, 0);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = body; ctx.beginPath();
    ctx.moveTo(-52 * u, -3 * u);
    ctx.quadraticCurveTo(-54 * u, -17 * u, -34 * u, -21 * u);
    ctx.quadraticCurveTo(0, -28 * u, 36 * u, -21 * u);
    ctx.quadraticCurveTo(56 * u, -16 * u, 52 * u, -3 * u);
    ctx.closePath(); ctx.fill();

    // neck rising on the right, head looking down the road
    const headX = 38 * u + lean * 10 * u, headY = -74 * u;
    ctx.strokeStyle = body; ctx.lineCap = "round"; ctx.lineWidth = 24 * u;
    ctx.beginPath(); ctx.moveTo(26 * u, -18 * u);
    ctx.quadraticCurveTo(46 * u, -44 * u, headX, headY + 8 * u); ctx.stroke();
    ctx.strokeStyle = "rgba(160,110,20,.35)"; ctx.lineWidth = 5 * u;
    ctx.beginPath(); ctx.moveTo(36 * u, -20 * u);
    ctx.quadraticCurveTo(52 * u, -44 * u, headX + 8 * u, headY + 10 * u); ctx.stroke();

    // scarf streaming behind (player only)
    if (o.scarf) {
      const flap = Math.sin(clock * 16) * 7 * u, len = (46 + (o.speedPct || 0) * 46) * u;
      ctx.fillStyle = "#1f7fc4"; ctx.beginPath();
      ctx.moveTo(headX - 6 * u, headY + 16 * u);
      ctx.quadraticCurveTo(headX - len * 0.55, headY + 6 * u + flap, headX - len, headY + 18 * u - flap);
      ctx.quadraticCurveTo(headX - len * 0.5, headY + 26 * u + flap, headX - 4 * u, headY + 28 * u);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = "#16679f"; ctx.beginPath();
      ctx.moveTo(headX - 6 * u, headY + 22 * u);
      ctx.quadraticCurveTo(headX - len * 0.5, headY + 20 * u + flap, headX - len * 0.92, headY + 28 * u - flap);
      ctx.quadraticCurveTo(headX - len * 0.45, headY + 32 * u, headX - 4 * u, headY + 30 * u);
      ctx.closePath(); ctx.fill();
    }

    // shell: the hero shape
    const shX = -10 * u, shY = -56 * u, shR = 46 * u;
    const grad = ctx.createRadialGradient(shX - shR * 0.35, shY - shR * 0.4, shR * 0.15, shX, shY, shR * 1.15);
    grad.addColorStop(0, o.shellLight || "#ff9a5c");
    grad.addColorStop(0.55, o.shell || "#e85d3f");
    grad.addColorStop(1, o.shellDark || "#a93418");
    circle(shX, shY, shR, grad);
    ctx.lineWidth = 4.5 * u; ctx.strokeStyle = o.shellDark || "#a93418";
    ctx.beginPath(); ctx.arc(shX, shY, shR - 2 * u, 0, Math.PI * 2); ctx.stroke();
    // spiral whorls
    ctx.strokeStyle = "rgba(90,25,10,.55)"; ctx.lineCap = "round";
    for (let i = 0; i < 4; i++) {
      ctx.lineWidth = (5 - i * 0.7) * u;
      ctx.beginPath();
      ctx.arc(shX + i * 3.2 * u, shY + i * 2.4 * u, shR * (0.8 - i * 0.19),
        Math.PI * (0.15 + i * 0.22), Math.PI * (1.72 + i * 0.22));
      ctx.stroke();
    }
    circle(shX + 10 * u, shY + 8 * u, 8 * u, "rgba(90,25,10,.5)");
    // painted racing stripes + number roundel
    ctx.save(); ctx.beginPath(); ctx.arc(shX, shY, shR - 3 * u, 0, Math.PI * 2); ctx.clip();
    ctx.fillStyle = "rgba(255,246,224,.92)";
    ctx.save(); ctx.translate(shX, shY); ctx.rotate(-0.5);
    ctx.fillRect(-shR, -shR * 0.98, shR * 2, 11 * u);
    ctx.fillStyle = o.stripe || "#176b45"; ctx.fillRect(-shR, -shR * 0.98 + 11 * u, shR * 2, 6 * u);
    ctx.restore();
    ellipse(shX - shR * 0.38, shY - shR * 0.46, shR * 0.34, shR * 0.17, "rgba(255,255,255,.5)", -0.6);
    ctx.restore();
    if (o.number) {
      circle(shX - 16 * u, shY + 14 * u, 15 * u, "#fff8ea");
      ctx.lineWidth = 3 * u; ctx.strokeStyle = "rgba(90,25,10,.6)";
      ctx.beginPath(); ctx.arc(shX - 16 * u, shY + 14 * u, 15 * u, 0, Math.PI * 2); ctx.stroke();
      ctx.font = `900 ${21 * u}px system-ui, sans-serif`;
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillStyle = "#17251c"; ctx.fillText(o.number, shX - 16 * u, shY + 15 * u);
    }

    // head, goggles and eyestalks
    ellipse(headX, headY, 19 * u, 16 * u, body);
    ellipse(headX + 6 * u, headY + 6 * u, 12 * u, 8 * u, "rgba(217,168,60,.55)");
    const sway = Math.sin(clock * 7 + (o.phase || 0)) * 3 * u + lean * 12 * u;
    for (const side of [-1, 1]) {
      const ex = headX + side * 13 * u + sway, ey = headY - 38 * u - (side > 0 ? 4 * u : 0);
      ctx.strokeStyle = body; ctx.lineWidth = 7 * u; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(headX + side * 7 * u, headY - 12 * u);
      ctx.quadraticCurveTo(headX + side * 15 * u, headY - 26 * u, ex, ey + 6 * u); ctx.stroke();
      circle(ex, ey, 9.5 * u, "#ffffff");
      circle(ex + lean * 3.5 * u, ey + 1 * u, 5 * u, "#17251c");
      circle(ex + lean * 3.5 * u - 1.8 * u, ey - 1.6 * u, 1.9 * u, "#ffffff");
    }
    // goggle strap + lenses pushed up on the head
    ctx.strokeStyle = "#374151"; ctx.lineWidth = 6 * u;
    ctx.beginPath(); ctx.moveTo(headX - 18 * u, headY - 6 * u);
    ctx.quadraticCurveTo(headX, headY - 14 * u, headX + 18 * u, headY - 6 * u); ctx.stroke();
    for (const side of [-1, 1]) {
      ellipse(headX + side * 9 * u, headY - 10 * u, 8.5 * u, 6.5 * u, "#274b63");
      ellipse(headX + side * 9 * u - 2 * u, headY - 12 * u, 3.4 * u, 2.2 * u, "rgba(180,230,255,.85)", -0.5);
    }
    // determined little mouth
    ctx.strokeStyle = "rgba(120,75,10,.8)"; ctx.lineWidth = 3 * u; ctx.lineCap = "round";
    ctx.beginPath(); ctx.arc(headX + 5 * u, headY + 6 * u, 6 * u, 0.15 * Math.PI, 0.8 * Math.PI); ctx.stroke();
    ellipse(headX - 12 * u, headY + 7 * u, 5.5 * u, 3.6 * u, "rgba(240,120,90,.55)");
    ctx.restore();
  }

  /* ---------------- render ---------------- */
  function render() {
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    const cameraZ = Math.max(0, state.position - CAMERA_BACK);
    const playerSeg = R.segmentAt(state.position);
    const pct = (state.position % R.SEGMENT_LENGTH) / R.SEGMENT_LENGTH;
    const playerY = lerp(playerSeg.y1, playerSeg.y2, pct);
    const cameraY = playerY + CAMERA_HEIGHT;
    const base = R.segmentAt(cameraZ);
    const basePct = (cameraZ % R.SEGMENT_LENGTH) / R.SEGMENT_LENGTH;

    if (shake > 0.2) ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake * 0.7);
    drawBackground();

    let x = 0, dx = -(base.curve * basePct), maxY = H;
    const drawn = [];
    for (let n = 0; n < DRAW_DISTANCE; n++) {
      const seg = R.SEGMENTS[base.index + n];
      if (!seg) break;
      const p1 = project(seg.y1, seg.z, state.playerX * R.ROAD_WIDTH - x, cameraY, cameraZ);
      const p2 = project(seg.y2, seg.z + R.SEGMENT_LENGTH,
        state.playerX * R.ROAD_WIDTH - x - dx, cameraY, cameraZ);
      x += dx; dx += seg.curve;
      seg._clip = maxY;
      if (p1.cz <= cameraDepth() || p2.y >= p1.y || p2.y >= maxY) { seg._p1 = null; continue; }
      seg._p1 = p1; seg._p2 = p2;
      drawSegment(seg, p1, p2);
      const fog = Math.pow(n / DRAW_DISTANCE, 2.2) * 0.82;
      if (fog > 0.03) {
        ctx.fillStyle = `rgba(178,220,205,${fog})`;
        ctx.fillRect(0, p2.y, W, Math.max(1, p1.y - p2.y));
      }
      maxY = p1.y;
      drawn.push(seg);
    }

    for (let n = drawn.length - 1; n >= 0; n--)
      if (drawn[n].shortcut) drawShortcut(drawn[n], drawn[n]._p1, drawn[n]._p2);

    // sprites and rivals, far to near
    for (let n = drawn.length - 1; n >= 0; n--) {
      const seg = drawn[n];
      for (const sprite of seg.sprites) drawSprite(sprite, seg._p1, seg._clip);
      for (const rival of state.rivals) {
        if (R.segmentAt(rival.position) !== seg) continue;
        const p = seg._p1;
        const size = p.scale * 780 * W / 2;
        if (size < 4) continue;
        drawSnail(p.x + rival.x * p.w, p.y, size, {
          shell: rival.color, shellDark: rival.shell, shellLight: "#ffffff",
          lean: clamp(seg.curve * 0.12, -0.7, 0.7), trail: size > 26,
          bob: Math.sin(clock * 10 + rival.grid) * 2, phase: rival.grid,
          stripe: "#f6f3e8",
        });
        if (state.multiplayer && rival.name && size > 24) {
          const label = rival.connected === false ? `${rival.name} · 断线` : rival.name;
          text(label, p.x + rival.x * p.w, p.y - size * 1.08,
            clamp(size * 0.22, 11, 20), "#ffffff", "center", 900);
        }
      }
    }

    drawParticles();
    drawPlayer(playerSeg);
    drawHud();
  }

  function drawPlayer(playerSeg) {
    const speedPct = state.speed / R.MAX_SPEED;
    const size = clamp(Math.min(W * 0.40, H * 0.27), 118, 228);
    const x = W / 2 + state.steer * W * 0.012;
    const y = H - H * 0.045 - (state.surface === "grass" ? Math.abs(Math.sin(clock * 34)) * 7 : 0);
    if (state.boostSeconds > 0) {   // green wind streaks
      ctx.strokeStyle = "rgba(90,255,180,.75)"; ctx.lineCap = "round";
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2 + Math.sin(i * 7) * 0.2;
        const r0 = size * (0.75 + (clock * 3 + i * 0.37) % 0.9);
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(x + Math.cos(a) * r0, y - size * 0.55 + Math.sin(a) * r0 * 0.62);
        ctx.lineTo(x + Math.cos(a) * (r0 + size * 0.34), y - size * 0.55 + Math.sin(a) * (r0 + size * 0.34) * 0.62);
        ctx.stroke();
      }
    }
    drawSnail(x, y, size, {
      lean: state.steer * (state.drifting ? 1.25 : 0.8) + clamp(playerSeg.curve * 0.05, -0.3, 0.3),
      yaw: state.drifting ? state.steer : state.steer * 0.35,
      bob: state.phase === "running" ? Math.sin(clock * (8 + speedPct * 9)) * (1.5 + speedPct * 2.5) : Math.sin(clock * 2.4) * 1.6,
      trail: state.speed > 500, scarf: true, number: "7", speedPct,
    });
    if (state.drifting || state.driftCharge > 0.1) {
      const w = size * 0.9, bx = x - w / 2, by = y + 14;
      roundRect(bx, by, w, 9, 5, "rgba(10,35,22,.55)");
      roundRect(bx + 2, by + 2, (w - 4) * clamp(state.driftCharge / 0.65, 0, 1), 5, 3,
        state.driftCharge >= 0.65 ? "#3dff9a" : "#ffcf4d");
    }
  }

  function drawParticles() {
    for (const p of particles) {
      ctx.globalAlpha = clamp(p.life, 0, 1) * 0.8;
      circle(p.x, p.y, p.r, p.color);
    }
    ctx.globalAlpha = 1;
  }

  function spawnParticles(dt) {
    const size = clamp(Math.min(W * 0.40, H * 0.27), 118, 228);
    const x = W / 2, y = H - H * 0.05;
    const emit = (n, color, spread, up) => {
      for (let i = 0; i < n; i++) particles.push({
        x: x + (Math.random() - 0.5) * size * 0.8, y: y - Math.random() * 8,
        vx: (Math.random() - 0.5) * spread - state.steer * 190,
        vy: 60 + Math.random() * up, r: 3 + Math.random() * 8,
        life: 0.7 + Math.random() * 0.5, color,
      });
    };
    if (state.phase === "running") {
      if (state.drifting) emit(3, "rgba(235,255,240,.9)", 260, 220);
      if (state.surface === "grass" && state.speed > 1200) emit(3, "rgba(120,95,55,.9)", 340, 300);
      if (state.boostSeconds > 0) emit(2, "rgba(70,255,170,.9)", 120, 380);
    }
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx * dt; p.y += p.vy * dt; p.r += 14 * dt; p.life -= dt * 1.5;
      if (p.life <= 0) particles.splice(i, 1);
    }
  }

  function fmt(ms) {
    const s = ms / 1000;
    return s >= 60 ? `${Math.floor(s / 60)}:${(s % 60).toFixed(2).padStart(5, "0")}` : s.toFixed(2);
  }

  function drawHud() {
    if (state.phase === "ready") return;
    const pad = clamp(W * 0.025, 12, 30);
    const progress = clamp((state.position - 1600) / (R.FINISH_Z - 1600), 0, 1);
    // progress rail with everyone on it
    const railW = Math.min(W * 0.52, 560), railX = W / 2 - railW / 2, railY = pad + 6;
    roundRect(railX - 8, railY - 9, railW + 16, 18, 9, "rgba(8,30,20,.5)");
    roundRect(railX, railY - 3, railW, 6, 3, "rgba(255,255,255,.35)");
    roundRect(railX, railY - 3, railW * progress, 6, 3, "#3dff9a");
    for (const r of state.rivals)
      circle(railX + railW * clamp((r.position - 1600) / (R.FINISH_Z - 1600), 0, 1), railY, 5, r.color);
    circle(railX + railW * progress, railY, 7.5, "#e85d3f");
    ctx.lineWidth = 2.5; ctx.strokeStyle = "#fff";
    ctx.beginPath(); ctx.arc(railX + railW * progress, railY, 7.5, 0, Math.PI * 2); ctx.stroke();

    const big = clamp(Math.min(W, H) * 0.085, 34, 68);
    roundRect(pad - 8, pad + 14, big * 1.75, big * 1.42, 16, "rgba(8,30,20,.52)");
    roundRect(W - pad - big * 1.62, pad + 14, big * 1.7, big * 1.42, 16, "rgba(8,30,20,.52)");
    roundRect(W / 2 - big * 1.05, pad + 18, big * 2.1, big * 0.78, 14, "rgba(8,30,20,.52)");
    if (state.multiplayer) {
      // Live room size only; the HUD never guesses a formal placing.
      text(`${state.rivals.length + 1}`, pad + big * 0.42, pad + big * 0.62, big, "#ffffff", "center", 900);
      text("人同局", pad + big * 0.42, pad + big * 1.22, 13, "rgba(255,255,255,.85)");
    } else {
      text(`${R.racePosition(state)}`, pad + big * 0.42, pad + big * 0.62, big, "#ffffff", "center", 900);
      text(`/ 6`, pad + big * 1.02, pad + big * 0.78, big * 0.42, "rgba(255,255,255,.85)", "left", 800);
      text("名次", pad + big * 0.42, pad + big * 1.22, 13, "rgba(255,255,255,.85)");
    }

    text(fmt(state.elapsedMs), W / 2, pad + 42, clamp(big * 0.62, 24, 42), "#ffffff", "center", 900);

    const kmh = Math.round(state.speed / R.MAX_SPEED * 118);
    text(`${kmh}`, W - pad - big * 0.82, pad + big * 0.62, big,
      state.boostSeconds > 0 ? "#3dff9a" : "#ffffff", "center", 900);
    text("km/h", W - pad - big * 0.82, pad + big * 1.22, 13, "rgba(255,255,255,.85)");

    const note = state.phase !== "running" ? ""
      : state.surface === "grass" ? "草地里好慢，快回赛道！"
      : state.surface === "shortcut" ? "木板桥近道！"
      : state.boostSeconds > 0 ? "加速！"
      : state.drifting && state.driftCharge >= 0.65 ? "松开漂移冲刺！" : "";
    if (note) text(note, W / 2, H * (state.multiplayer ? 0.25 : 0.17), clamp(Math.min(W, H) * 0.045, 18, 34),
      state.surface === "grass" ? "#ffd166" : "#3dff9a", "center", 900);

    if (state.phase === "countdown") {
      const n = Math.ceil(state.countdown - 0.6);
      for (let i = 0; i < 3; i++)
        circle(W / 2 + (i - 1) * 54, H * 0.2, 19, i < 3 - n + 1 ? "#e6392f" : "rgba(20,30,25,.65)");
      const frac = 1 - ((state.countdown - 0.6) % 1);
      const scale = 1 + Math.max(0, 0.35 - frac) * 1.4;
      text(n > 0 ? String(n) : "GO!", W / 2, H * 0.38,
        clamp(Math.min(W, H) * 0.24, 80, 190) * scale, n > 0 ? "#ffffff" : "#3dff9a", "center", 900);
    }
  }

  /* ---------------- overlays ---------------- */
  let shownPhase = "";
  function syncOverlay() {
    if (state.phase === shownPhase) return;
    shownPhase = state.phase;
    const hint = document.getElementById("hint");
    hint.style.display = state.phase === "running" ? "" : "none";
    hint.textContent = state.multiplayer
      ? "← / → 或 A / D 转向 · 空格漂移/刹车"
      : "← / → 或 A / D 转向 · 空格漂移/刹车 · R 重新开始";
    if (state.phase === "ready" && state.multiplayer) {
      overlay.hidden = true;       // the room lobby panel owns this screen
      statusEl.textContent = "在房间大厅等待开始";
    } else if (state.phase === "ready") {
      overlay.hidden = false;
      overlayCard.innerHTML = `
        <p class="kicker">花园大奖赛 · 一条赛道 · 6 只蜗牛</p>
        <h1>极速蜗牛</h1>
        <p class="lead">自动前进，先到终点者赢。靠走线、漂移、绿色加速箭头和木板桥近道取胜——冲进草地会慢得像真蜗牛。</p>
        <div class="keys">
          <span><b>← →</b> 或 <b>A D</b> 转向</span>
          <span><b>空格</b> 漂移/刹车</span>
          <span>手机按屏幕左/右，另有漂移按钮</span>
        </div>
        <p class="tip">弯道里按住漂移蓄力，松开就冲刺；发卡弯右侧有木板桥。</p>`;
      startButton.hidden = false; restartButton.hidden = true;
      statusEl.textContent = "准备好后开始比赛";
    } else if (state.phase === "finished" && state.multiplayer) {
      // multiplayer.js owns this screen: waiting for the server, then its
      // frozen results.  A local crossing is not a placing yet, and a
      // snail the server stopped at the deadline never reached the line.
      overlay.hidden = true;
      statusEl.textContent = "正式名次以服务器结算为准";
    } else if (state.phase === "finished") {
      overlay.hidden = false;
      const place = state.finishPosition || R.racePosition(state);
      const medal = ["冠军！花园里最快的蜗牛", "第二名，就差一个弯", "第三名，站上花盆领奖台"][place - 1]
        || `第 ${place} 名完赛`;
      overlayCard.innerHTML = `
        <p class="kicker">到达终点</p>
        <h1 class="result">${medal}</h1>
        <p class="big-time">${fmt(state.elapsedMs)} 秒</p>
        <div class="keys">
          <span>绿色加速箭头 <b>${state.boostsHit.length} / 4</b></span>
          <span>木板桥近道 <b>${state.shortcutUsed ? "走过了" : "没走"}</b></span>
        </div>`;
      startButton.hidden = true;
      restartButton.hidden = false;
      statusEl.textContent = `到达终点，用时 ${fmt(state.elapsedMs)} 秒`;
    } else {
      overlay.hidden = true;
      statusEl.textContent = state.phase === "countdown" ? "倒计时" : "比赛中";
    }
  }

  /* ---------------- loop and input ---------------- */
  let last = null, accumulator = 0;
  function frame(now) {
    const dt = last === null ? 0 : Math.min(0.1, (now - last) / 1000);
    last = now; clock += dt;
    accumulator += dt;
    const step = 1 / 120;
    while (accumulator >= step) {
      state = R.stepRace(state, input(), step);
      accumulator -= step;
    }
    const seg = R.segmentAt(state.position);
    const speedPct = state.speed / R.MAX_SPEED;
    skyShift += seg.curve * speedPct * dt * 26;
    hillShift += seg.curve * speedPct * dt * 58;
    shake = state.surface === "grass" && state.speed > 900 ? 7
      : state.boostSeconds > 0 ? 2.2 : Math.max(0, shake - dt * 30);
    spawnParticles(dt);
    render();
    syncOverlay();
    requestAnimationFrame(frame);
  }

  function begin() { active.clear(); particles.length = 0; shownPhase = ""; }
  startButton.addEventListener("click", () => { begin(); state = R.startRace(state); });
  restartButton.addEventListener("click", () => { begin(); state = R.startRace(R.restartRace()); });

  const keys = { ArrowLeft: "left", a: "left", A: "left", ArrowRight: "right",
    d: "right", D: "right", " ": "drift" };
  window.addEventListener("keydown", (event) => {
    if (event.target && /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName)) return;
    if (!state.multiplayer && (event.key === "Enter" || event.key === " ") && state.phase === "ready") {
      event.preventDefault(); begin(); state = R.startRace(state); return;
    }
    if (!state.multiplayer && (event.key === "r" || event.key === "R")) { begin(); state = R.startRace(R.restartRace()); return; }
    const control = keys[event.key];
    if (!control) return;
    event.preventDefault(); active.add(`key:${control}`);
  });
  window.addEventListener("keyup", (event) => {
    const control = keys[event.key];
    if (control) active.delete(`key:${control}`);
  });
  window.addEventListener("blur", () => active.clear());

  document.querySelectorAll("[data-control]").forEach((button) => {
    const token = `button:${button.dataset.control}`;
    const release = () => { active.delete(token); button.classList.remove("down"); };
    button.addEventListener("pointerdown", (event) => {
      event.preventDefault(); button.setPointerCapture?.(event.pointerId);
      active.add(token); button.classList.add("down");
    });
    ["pointerup", "pointercancel", "lostpointercapture"].forEach((n) => button.addEventListener(n, release));
    button.addEventListener("contextmenu", (e) => e.preventDefault());
  });

  // Holding the left or right half of the screen also steers.
  const screenPointers = new Map();
  canvas.addEventListener("pointerdown", (event) => {
    if (state.phase !== "running" && state.phase !== "countdown") return;
    const token = `screen${event.pointerId}:${event.clientX < W / 2 ? "left" : "right"}`;
    screenPointers.set(event.pointerId, token); active.add(token);
  });
  const releaseScreen = (event) => {
    const token = screenPointers.get(event.pointerId);
    if (token) { active.delete(token); screenPointers.delete(event.pointerId); }
  };
  ["pointerup", "pointercancel"].forEach((n) => canvas.addEventListener(n, releaseScreen));

  // Deterministic scene for screenshot checks, e.g. ?demo=1&z=92000&x=1.8
  const params = new URLSearchParams(location.search);
  if (params.has("demo")) {
    state = { ...R.createRace(), phase: params.get("phase") || "running",
      position: Number(params.get("z") || 30000), playerX: Number(params.get("x") || 0),
      speed: Number(params.get("speed") || 8000), elapsedMs: Number(params.get("ms") || 18420),
      steer: Number(params.get("steer") || 0), drifting: params.has("drift"),
      driftCharge: params.has("drift") ? 0.8 : 0,
      boostSeconds: params.has("boost") ? 1.5 : 0,
      countdown: Number(params.get("countdown") || 2.4) };
    state.surface = R.surfaceAt(state.position, state.playerX);
    state.rivals = state.rivals.map((r, i) => ({ ...r,
      position: state.position + [2600, 6200, 11000, -4000, 17000][i],
      x: [-0.5, 0.45, -0.2, 0.6, 0.1][i], speed: 7600 }));
    clock = 4.2;
    if (params.has("still")) { render(); syncOverlay(); }
  }
  window.TurboGame = {
    get state() { return state; },
    set state(v) { state = v; shownPhase = ""; },
    begin,
  };
  if (!params.has("still")) requestAnimationFrame(frame);
  else { render(); syncOverlay(); }
})();
