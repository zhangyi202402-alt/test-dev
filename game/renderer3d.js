import * as THREE from "./vendor/three.module.min.js";
import {
  createEffects, createQualityController, effectState, initialTier,
  normalizeQualityMode,
} from "./effects3d.js";

/*
 * True-3D renderer for Issue #20.
 *
 * The race model in race.js is still the only source of truth.  This
 * module reads state through track3d.js and draws it; it never advances
 * physics, invents positions, or talks to the room server.
 */

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const lerp = (a, b, t) => a + (b - a) * t;

function canvasTexture(width, height, draw, repeatX = 1, repeatY = 1) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext("2d"), width, height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(repeatX, repeatY);
  texture.anisotropy = 4;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/*
 * #44 building/scenery beautification, following the #41 method:
 * cute rounded shapes + candy palette (60/30/10, warm light / cool
 * shadow), PBR MeshStandardMaterial by default, MeshPhysicalMaterial
 * clearcoat only for hero glossy pieces (coast water), MeshToonMaterial
 * 4-step only for flat sign/banner boards.  All textures are canvas
 * generated; no external assets, no copied IP.
 */
function seededRand(seed) {
  let state = seed % 2147483648;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

let toonGradientMap = null;
function toonMaterial(options = {}) {
  if (!toonGradientMap) {
    toonGradientMap = new THREE.DataTexture(
      new Uint8Array([90, 150, 205, 255]), 4, 1, THREE.RedFormat,
    );
    toonGradientMap.minFilter = THREE.NearestFilter;
    toonGradientMap.magFilter = THREE.NearestFilter;
    toonGradientMap.needsUpdate = true;
  }
  return new THREE.MeshToonMaterial({ gradientMap: toonGradientMap, ...options });
}

function speckle(ctx, w, h, rand, colors, count, size = 2) {
  for (let i = 0; i < count; i++) {
    ctx.fillStyle = colors[Math.floor(rand() * colors.length)];
    ctx.beginPath();
    ctx.arc(rand() * w, rand() * h, size * (0.5 + rand()), 0, Math.PI * 2);
    ctx.fill();
  }
}

// B06: warm blue-grey asphalt, polished wheel bands, candy red/cream
// kerbs with a soft bevel line, cream edge lines and lane dashes.
function roadTexture() {
  return canvasTexture(512, 256, (ctx, w, h) => {
    const grad = ctx.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, "#4a5058");
    grad.addColorStop(0.5, "#565e66");
    grad.addColorStop(1, "#4a5058");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    const rand = seededRand(918273);
    for (let i = 0; i < 5200; i++) {
      const shade = 66 + Math.floor(rand() * 48);
      ctx.fillStyle = `rgb(${shade},${shade + 5},${shade + 12})`;
      ctx.fillRect(rand() * w, rand() * h, 1.7, 1.7);
    }
    // Polished bands where the snails actually roll.
    for (const x of [w * 0.3, w * 0.7]) {
      const band = ctx.createLinearGradient(x - 52, 0, x + 52, 0);
      band.addColorStop(0, "rgba(255,244,214,0)");
      band.addColorStop(0.5, "rgba(255,244,214,.10)");
      band.addColorStop(1, "rgba(255,244,214,0)");
      ctx.fillStyle = band;
      ctx.fillRect(x - 52, 0, 104, h);
    }
    const edge = w * 0.061;
    for (const x of [0, w - edge]) {
      ctx.fillStyle = "#e4573d";
      ctx.fillRect(x, 0, edge, h / 2);
      ctx.fillStyle = "#fff3da";
      ctx.fillRect(x, h / 2, edge, h / 2);
      ctx.fillStyle = "rgba(255,255,255,.35)";
      ctx.fillRect(x + (x === 0 ? edge - 4 : 0), 0, 4, h);
      ctx.fillStyle = "rgba(60,30,20,.28)";
      ctx.fillRect(x, h / 2 - 3, edge, 3);
      ctx.fillRect(x, h - 3, edge, 3);
    }
    ctx.fillStyle = "#fdf6df";
    ctx.fillRect(edge + 6, 0, 6, h);
    ctx.fillRect(w - edge - 12, 0, 6, h);
    for (const x of [w * 0.365, w * 0.635]) {
      ctx.fillStyle = "rgba(0,0,0,.18)";
      ctx.fillRect(x - 4, 3, 9, h * 0.52);
      ctx.fillStyle = "#fff8e2";
      ctx.fillRect(x - 5, 0, 9, h * 0.52);
    }
  });
}

// Leaf/grass speckle shared by canopies and bushes (B30/B31/B34).
function grassTexture() {
  return canvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    const rand = seededRand(13579);
    for (let i = 0; i < 2600; i++) {
      ctx.strokeStyle = rand() > 0.5 ? "rgba(30,90,40,.35)" : "rgba(255,255,220,.30)";
      ctx.lineWidth = 1.6;
      const x = rand() * w, y = rand() * h;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + rand() * 6 - 3, y - 4 - rand() * 7);
      ctx.stroke();
    }
    speckle(ctx, w, h, rand, ["rgba(255,255,255,.5)", "rgba(20,70,30,.25)"], 260, 2.4);
  }, 2, 2);
}

// B11: warm planks with grain, rounded ends and nail heads.
function plankTexture() {
  return canvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = "#8a5a2b";
    ctx.fillRect(0, 0, w, h);
    const rand = seededRand(4242);
    for (let y = 0, row = 0; y < h; y += 32, row++) {
      const tones = ["#c98d4b", "#bd7f3e", "#d69c58", "#b57736"];
      ctx.fillStyle = tones[row % tones.length];
      ctx.beginPath();
      ctx.roundRect(2, y + 2, w - 4, 28, 7);
      ctx.fill();
      ctx.strokeStyle = "rgba(110,66,26,.45)";
      ctx.lineWidth = 1.4;
      for (let g = 0; g < 4; g++) {
        const gy = y + 7 + rand() * 18;
        ctx.beginPath();
        ctx.moveTo(8, gy);
        ctx.bezierCurveTo(w * 0.35, gy + rand() * 4 - 2, w * 0.65, gy + rand() * 4 - 2, w - 8, gy);
        ctx.stroke();
      }
      ctx.fillStyle = "rgba(70,42,16,.8)";
      for (const x of [20, w - 20]) {
        ctx.beginPath();
        ctx.arc(x, y + 16, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }, 1, 8);
}

// B13/B14: bevelled checker cells; start gets a green edge stripe,
// finish a gold one, so the two lines read differently at speed.
function checkerTexture(accent = "#2e9e62") {
  return canvasTexture(512, 128, (ctx, w, h) => {
    ctx.fillStyle = accent;
    ctx.fillRect(0, 0, w, h);
    const cell = w / 12;
    const top = 14, cellH = (h - 28) / 3;
    for (let x = 0; x < 12; x++) {
      for (let y = 0; y < 3; y++) {
        ctx.fillStyle = (x + y) % 2 ? "#23272c" : "#fffaf0";
        ctx.fillRect(x * cell + 1, top + y * cellH + 1, cell - 2, cellH - 2);
        ctx.fillStyle = "rgba(255,255,255,.22)";
        ctx.fillRect(x * cell + 1, top + y * cellH + 1, cell - 2, 4);
      }
    }
  });
}

// B10: mint boost pad with rounded corners, white chevrons with a
// deep-green outline and a glowing rim; direction stays unmistakable.
function boostTexture() {
  const texture = canvasTexture(256, 256, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    const grad = ctx.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, "rgba(16,185,129,.88)");
    grad.addColorStop(0.5, "rgba(52,224,160,.92)");
    grad.addColorStop(1, "rgba(16,185,129,.88)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.roundRect(6, 6, w - 12, h - 12, 34);
    ctx.fill();
    ctx.strokeStyle = "rgba(220,255,238,.95)";
    ctx.lineWidth = 7;
    ctx.stroke();
    // The ground plane maps canvas-left to race-forward.
    for (const x of [48, 128, 208]) {
      ctx.beginPath();
      ctx.moveTo(x + 32, h * 0.16);
      ctx.lineTo(x - 36, h * 0.5);
      ctx.lineTo(x + 32, h * 0.84);
      ctx.lineTo(x + 60, h * 0.84);
      ctx.lineTo(x - 6, h * 0.5);
      ctx.lineTo(x + 60, h * 0.16);
      ctx.closePath();
      ctx.fillStyle = "#f4fff8";
      ctx.fill();
      ctx.strokeStyle = "rgba(6,95,60,.55)";
      ctx.lineWidth = 4;
      ctx.stroke();
    }
  });
  texture.center.set(0.5, 0.5);
  texture.rotation = 0;
  return texture;
}

// Flat boards (B15/B16/B19-B22) get a rounded, bordered, dotted
// sign face; the board itself is MeshToonMaterial (#41 rule).
function textTexture(text, background, foreground = "#ffffff") {
  return canvasTexture(1024, 160, (ctx, w, h) => {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, background);
    grad.addColorStop(1, background);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "rgba(255,255,255,.16)";
    ctx.fillRect(0, 0, w, h * 0.42);
    const rand = seededRand(text.length * 977 + 31);
    speckle(ctx, w, h, rand, ["rgba(255,255,255,.20)", "rgba(0,0,0,.08)"], 90, 5);
    ctx.strokeStyle = "rgba(255,250,235,.92)";
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.roundRect(14, 14, w - 28, h - 28, 42);
    ctx.stroke();
    ctx.font = "900 84px system-ui, 'PingFang SC', 'Microsoft YaHei', sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "rgba(0,0,0,.28)";
    ctx.fillText(text, w / 2, h / 2 + 7, w - 130);
    ctx.fillStyle = foreground;
    ctx.fillText(text, w / 2, h / 2 + 2, w - 130);
  });
}

// Warm stone blocks for tunnel arches/walls and cliff strata (B07/B27/B28).
function stoneTexture(base = "#cbb59a", dark = "#a98f6f", light = "#e6d3b3") {
  return canvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);
    const rand = seededRand(777);
    const rowH = 42;
    for (let y = 0, row = 0; y < h; y += rowH, row++) {
      const offset = row % 2 ? -42 : 0;
      for (let x = offset; x < w; x += 84) {
        ctx.fillStyle = rand() > 0.5 ? light : base;
        ctx.beginPath();
        ctx.roundRect(x + 3, y + 3, 78, rowH - 6, 10);
        ctx.fill();
        ctx.fillStyle = "rgba(255,255,255,.25)";
        ctx.fillRect(x + 8, y + 6, 68, 5);
      }
    }
    speckle(ctx, w, h, rand, [dark, "rgba(255,255,255,.35)"], 700, 1.8);
  }, 3, 1.5);
}

// Vertical bands by default; horizontal=true makes bands along v
// (buoy stripes, palm rings, awning stripes along its length).
function stripesTexture(colors, repeat = 6, horizontal = false) {
  return canvasTexture(256, 128, (ctx, w, h) => {
    const stripe = (horizontal ? h : w) / colors.length;
    colors.forEach((color, i) => {
      ctx.fillStyle = color;
      if (horizontal) ctx.fillRect(0, i * stripe, w, stripe + 1);
      else ctx.fillRect(i * stripe, 0, stripe + 1, h);
    });
    ctx.fillStyle = "rgba(255,255,255,.18)";
    ctx.fillRect(0, 0, w, h * 0.3);
    ctx.fillStyle = "rgba(90,40,20,.16)";
    ctx.fillRect(0, h * 0.78, w, h * 0.22);
  }, horizontal ? 1 : repeat, horizontal ? repeat : 1);
}

// Soft vertical gradient (mountains, dunes, hills: B40/B41/B43).
function gradientTexture(top, bottom) {
  return canvasTexture(64, 256, (ctx, w, h) => {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, top);
    grad.addColorStop(1, bottom);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    const rand = seededRand(99);
    speckle(ctx, w, h, rand, ["rgba(255,255,255,.16)", "rgba(0,0,0,.10)"], 320, 2);
  });
}

function labelTexture(text, accent = "#ffd166") {
  // P18 (#43): glossy pill name plate -- warm gradient, accent dot,
  // soft outline and a little pointer towards the snail below.
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 140;
  const ctx = canvas.getContext("2d");
  const grad = ctx.createLinearGradient(0, 10, 0, 104);
  grad.addColorStop(0, "rgba(24,84,58,.92)");
  grad.addColorStop(1, "rgba(7,40,28,.94)");
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.roundRect(10, 12, 492, 88, 44);
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,.85)";
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(232, 98);
  ctx.lineTo(280, 98);
  ctx.lineTo(256, 132);
  ctx.closePath();
  ctx.fillStyle = "rgba(7,40,28,.94)";
  ctx.fill();
  ctx.beginPath();
  ctx.arc(62, 56, 24, 0, Math.PI * 2);
  ctx.fillStyle = accent;
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,.9)";
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.fillStyle = "#ffffff";
  ctx.font = "900 44px system-ui, 'PingFang SC', 'Microsoft YaHei', sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.shadowColor = "rgba(0,0,0,.35)";
  ctx.shadowBlur = 4;
  ctx.shadowOffsetY = 2;
  ctx.fillText(text, 282, 58, 380);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function ribbonGeometry(world, race, offsets, lifts, uvScale = 0.5, startRow = 0, endRow = race.SEGMENTS.length, transform = null) {
  const positions = [];
  const uvs = [];
  const indices = [];
  const rows = endRow - startRow + 1;
  for (let row = 0; row < rows; row++) {
    const i = startRow + row;
    const position = Math.min(i * race.SEGMENT_LENGTH, race.TRACK_LENGTH - 1);
    offsets.forEach((offset, j) => {
      // #27: a transform reshapes a row for narrow cliff stretches,
      // where the road shrinks and the terrain falls away.
      const [off, lift] = transform ? transform(i, offset, lifts[j] || 0)
        : [offset, lifts[j] || 0];
      const point = world.pointAt(position, off, lift);
      positions.push(point.x, point.y, point.z);
      uvs.push(j / (offsets.length - 1), i * uvScale);
    });
  }
  for (let i = 0; i < rows - 1; i++) {
    for (let j = 0; j < offsets.length - 1; j++) {
      const a = i * offsets.length + j;
      const b = a + offsets.length;
      indices.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function shortcutGeometry(world, race) {
  const entries = world.shortcut;
  const positions = [];
  const uvs = [];
  const indices = [];
  entries.forEach((entry, i) => {
    for (const side of [-1, 1]) {
      const point = world.pointAt(
        entry.segment * race.SEGMENT_LENGTH,
        entry.center + side * entry.width,
        0.55,
      );
      positions.push(point.x, point.y, point.z);
      uvs.push(side < 0 ? 0 : 1, i * 0.35);
    }
  });
  for (let i = 0; i < entries.length - 1; i++) {
    const a = i * 2;
    indices.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function orientedPlane(world, position, lateralX, width, length, lift = 0.04) {
  const point = world.pointAt(position, lateralX, lift);
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, length));
  mesh.rotation.order = "YXZ";
  mesh.rotation.y = -point.heading;
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(point.x, point.y, point.z);
  return mesh;
}

// B15/B16: candy gantry -- cream posts with coral bands and ball
// finials, a toon banner board and a row of festival bunting.
function buildGantry(world, race, segment, label, background) {
  const group = new THREE.Group();
  const point = world.pointAt(segment * race.SEGMENT_LENGTH, 0);
  group.position.set(point.x, point.y, point.z);
  group.rotation.y = -point.heading;
  const postMaterial = new THREE.MeshStandardMaterial({ color: 0xfff3da, roughness: 0.5 });
  const bandMaterial = new THREE.MeshStandardMaterial({ color: 0xe4573d, roughness: 0.45 });
  const finialMaterial = new THREE.MeshStandardMaterial({
    color: 0xffd166, roughness: 0.25, metalness: 0.35,
  });
  for (const side of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.72, 17, 14), postMaterial);
    post.name = "gantry-post";
    post.position.set(side * 25, 8.5, 0);
    post.castShadow = true;
    group.add(post);
    for (const y of [2.2, 12.6]) {
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.66, 0.17, 10, 20), bandMaterial);
      band.name = "gantry-post";
      band.rotation.x = Math.PI / 2;
      band.position.set(side * 25, y, 0);
      group.add(band);
    }
    const base = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.5, 1.1, 14), bandMaterial);
    base.name = "gantry-post";
    base.position.set(side * 25, 0.55, 0);
    base.castShadow = true;
    group.add(base);
    const finial = new THREE.Mesh(new THREE.SphereGeometry(1.05, 8, 5), finialMaterial);
    finial.name = "gantry-finial";
    finial.position.set(side * 25, 17.9, 0);
    finial.castShadow = true;
    group.add(finial);
  }
  const banner = new THREE.Mesh(
    new THREE.BoxGeometry(52, 6.2, 0.7),
    toonMaterial({ map: textTexture(label, background) }),
  );
  banner.name = "gantry-banner";
  banner.position.y = 15.6;
  banner.castShadow = true;
  group.add(banner);
  // Bunting: one instanced row of flattened cones, candy colours.
  const flagCount = 17;
  const flags = new THREE.InstancedMesh(
    new THREE.ConeGeometry(0.95, 2.3, 4),
    new THREE.MeshStandardMaterial({ roughness: 0.6, flatShading: true }),
    flagCount,
  );
  flags.name = "gantry-bunting";
  const flagColors = [0xe4573d, 0xffd166, 0x2ec4b6, 0xef6fae, 0x3b82c4, 0x7ac74f];
  for (let i = 0; i < flagCount; i++) {
    const x = -24 + i * 3;
    const sag = Math.sin((i / (flagCount - 1)) * Math.PI) * -1.1;
    setInstanceTransform(flags, i, { x, y: 11.6 + sag, z: 0 },
      { x: 1, y: 1, z: 0.32 }, 0, Math.PI);
    flags.setColorAt(i, new THREE.Color(flagColors[i % flagColors.length]));
  }
  group.add(flags);
  return group;
}

function setInstance(mesh, index, point, scale, rotationY = 0, scaleY = null) {
  const matrix = new THREE.Matrix4();
  const quaternion = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rotationY, 0));
  matrix.compose(
    new THREE.Vector3(point.x, point.y, point.z),
    quaternion,
    new THREE.Vector3(scale, scaleY ?? scale, scale),
  );
  mesh.setMatrixAt(index, matrix);
}

// B01-B05: each zone keeps its own ground identity in one candy
// palette -- mowed festival grass, warm city tiles, rippled sand,
// desert waves.  Repeat is tuned to the ribbon UVs (u across the
// terrain, v = segment * 0.16) so patterns stay square-ish.
function groundTexture(zone) {
  const palettes = {
    mountain: ["#67b04c", "#7cc35e", "#4f9440"],
    city: ["#bfae97", "#d8c6ab", "#9c8a72"],
    coast: ["#ecd9a8", "#f7e8bd", "#d9bd82"],
    desert: ["#eebd7d", "#f8d69a", "#dda85c"],
    "tunnel-festival": ["#74b95e", "#8ac873", "#5da34c"],
  };
  const [base, light, dark] = palettes[zone.id] || palettes.mountain;
  return canvasTexture(384, 384, (ctx, w, h) => {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);
    const rand = seededRand(4409 + zone.start);
    if (zone.id === "city") {
      // Warm pavement tiles with rounded grout and tint variation.
      const tile = w / 4;
      for (let y = 0; y < 4; y++) {
        for (let x = 0; x < 4; x++) {
          ctx.fillStyle = (x + y) % 2 ? light : base;
          ctx.beginPath();
          ctx.roundRect(x * tile + 4, y * tile + 4, tile - 8, tile - 8, 14);
          ctx.fill();
          ctx.fillStyle = "rgba(255,255,255,.20)";
          ctx.fillRect(x * tile + 10, y * tile + 8, tile - 20, 6);
        }
      }
      speckle(ctx, w, h, rand, [dark, "rgba(255,255,255,.4)"], 900, 1.8);
    } else if (zone.id === "coast" || zone.id === "desert") {
      // Wind ripples: soft wavy bands plus shell/pebble dots.
      for (let y = 12; y < h; y += 34) {
        ctx.strokeStyle = "rgba(255,252,235,.55)";
        ctx.lineWidth = 7;
        ctx.beginPath();
        for (let x = 0; x <= w; x += 16) {
          const yy = y + Math.sin((x / w) * Math.PI * 3 + y) * 7;
          if (x === 0) ctx.moveTo(x, yy); else ctx.lineTo(x, yy);
        }
        ctx.stroke();
        ctx.strokeStyle = "rgba(160,110,50,.28)";
        ctx.lineWidth = 4;
        ctx.beginPath();
        for (let x = 0; x <= w; x += 16) {
          const yy = y + 11 + Math.sin((x / w) * Math.PI * 3 + y) * 7;
          if (x === 0) ctx.moveTo(x, yy); else ctx.lineTo(x, yy);
        }
        ctx.stroke();
      }
      speckle(ctx, w, h, rand,
        zone.id === "coast"
          ? ["#fff6e0", "#f2b8a0", "#e8a2b4", dark]
          : [dark, "#fff0cd", "#c98d4b"], 420, 2.6);
    } else {
      // Grass: mowed stripes, blade speckle and tiny meadow flowers.
      for (let x = 0; x < w; x += w / 4) {
        ctx.fillStyle = (x / (w / 4)) % 2 ? "rgba(255,255,220,.10)" : "rgba(20,80,30,.08)";
        ctx.fillRect(x, 0, w / 4, h);
      }
      for (let i = 0; i < 3400; i++) {
        ctx.strokeStyle = rand() > 0.5 ? light : dark;
        ctx.lineWidth = 1.7;
        const x = rand() * w, y = rand() * h;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + rand() * 5 - 2.5, y - 5 - rand() * 7);
        ctx.stroke();
      }
      speckle(ctx, w, h, rand,
        ["#fff6c9", "#ffd1e8", "#ffffff", "#ffb3a0"], zone.id === "tunnel-festival" ? 200 : 110, 3);
    }
  }, 6, 0.42);
}

// B23: near-white facade so the per-instance candy tint becomes the
// wall colour; rounded framed windows (some warmly lit), flower
// boxes, a striped awning and an arched door on the ground floor.
function buildingTexture() {
  return canvasTexture(384, 512, (ctx, w, h) => {
    ctx.fillStyle = "#fdf8ee";
    ctx.fillRect(0, 0, w, h);
    const rand = seededRand(2024);
    speckle(ctx, w, h, rand, ["rgba(160,120,80,.10)", "rgba(255,255,255,.5)"], 500, 2);
    const cols = 4, rows = 5;
    const cellW = w / cols, cellH = (h - 120) / rows;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const x = col * cellW + 16, y = 22 + row * cellH;
        const lit = rand() > 0.72;
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.roundRect(x - 5, y - 5, cellW - 22, cellH - 18, 13);
        ctx.fill();
        const glass = ctx.createLinearGradient(x, y, x, y + cellH - 28);
        if (lit) {
          glass.addColorStop(0, "#ffe9a8");
          glass.addColorStop(1, "#f7b955");
        } else {
          glass.addColorStop(0, "#bfe6f7");
          glass.addColorStop(0.55, "#6fb6d9");
          glass.addColorStop(1, "#4a8fb8");
        }
        ctx.fillStyle = glass;
        ctx.beginPath();
        ctx.roundRect(x, y, cellW - 32, cellH - 28, 10);
        ctx.fill();
        ctx.fillStyle = "rgba(255,255,255,.55)";
        ctx.beginPath();
        ctx.moveTo(x + 6, y + cellH - 34);
        ctx.lineTo(x + 26, y + 5);
        ctx.lineTo(x + 40, y + 5);
        ctx.lineTo(x + 20, y + cellH - 34);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = "rgba(255,255,255,.85)";
        ctx.fillRect(x + (cellW - 32) / 2 - 2, y, 4, cellH - 28);
        if (rand() > 0.55) {
          ctx.fillStyle = "#8a5a3b";
          ctx.beginPath();
          ctx.roundRect(x - 2, y + cellH - 26, cellW - 28, 13, 6);
          ctx.fill();
          for (let f = 0; f < 7; f++) {
            ctx.fillStyle = ["#ff8fab", "#ffd166", "#ff6f61", "#c39bd3"][f % 4];
            ctx.beginPath();
            ctx.arc(x + 6 + f * (cellW - 40) / 6, y + cellH - 28, 5, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    }
    // Ground floor: striped awning, arched door, round window.
    const groundY = h - 104;
    for (let x = 0; x < w; x += 32) {
      ctx.fillStyle = (x / 32) % 2 ? "#ffffff" : "#e8e2d4";
      ctx.fillRect(x, groundY, 32, 30);
    }
    ctx.fillStyle = "rgba(120,80,40,.25)";
    ctx.fillRect(0, groundY + 30, w, 5);
    ctx.fillStyle = "#7a4a2b";
    ctx.beginPath();
    ctx.roundRect(w / 2 - 34, h - 72, 68, 72, [34, 34, 0, 0]);
    ctx.fill();
    ctx.fillStyle = "#9c6638";
    ctx.beginPath();
    ctx.roundRect(w / 2 - 26, h - 64, 52, 64, [26, 26, 0, 0]);
    ctx.fill();
    ctx.fillStyle = "#ffd166";
    ctx.beginPath();
    ctx.arc(w / 2 + 16, h - 34, 5, 0, Math.PI * 2);
    ctx.fill();
    for (const x of [52, w - 52]) {
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(x, h - 42, 27, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#8fd0ee";
      ctx.beginPath();
      ctx.arc(x, h - 42, 21, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}

function setInstanceTransform(mesh, index, point, scale, rotationY = 0, rotationZ = 0, rotationX = 0) {
  const matrix = new THREE.Matrix4();
  const quaternion = new THREE.Quaternion().setFromEuler(new THREE.Euler(rotationX, rotationY, rotationZ, "YXZ"));
  matrix.compose(
    new THREE.Vector3(point.x, point.y, point.z),
    quaternion,
    new THREE.Vector3(scale.x, scale.y, scale.z),
  );
  mesh.setMatrixAt(index, matrix);
}

function chunkedInstanced(group, items, geometry, material, transform, options = {}) {
  const chunks = new Map();
  for (const item of items) {
    const key = Math.floor(item.segment / 72);
    if (!chunks.has(key)) chunks.set(key, []);
    chunks.get(key).push(item);
  }
  for (const chunk of chunks.values()) {
    const mesh = new THREE.InstancedMesh(geometry, material, chunk.length);
    chunk.forEach((item, index) => transform(mesh, index, item));
    mesh.castShadow = Boolean(options.castShadow);
    mesh.receiveShadow = options.receiveShadow !== false;
    mesh.name = options.name || "scenery-instance";
    mesh.userData.segmentRange = [
      Math.min(...chunk.map((item) => item.segment)),
      Math.max(...chunk.map((item) => item.segment)),
    ];
    if (mesh.computeBoundingSphere) mesh.computeBoundingSphere();
    group.add(mesh);
  }
  return chunks.size;
}

function buildEnvironmentZones(world, race, track3d) {
  const group = new THREE.Group();
  const sceneryPlan = track3d.createSceneryPlan(race);
  const byKind = (kind) => sceneryPlan.filter((item) => item.kind === kind);
  const pointFor = (item, lift = 0, lateral = item.offset) =>
    world.pointAt(item.segment * race.SEGMENT_LENGTH, lateral, lift);
  const std = (color, roughness = 0.88, extra = {}) =>
    new THREE.MeshStandardMaterial({ color, roughness, ...extra });
  const leafMap = grassTexture();
  const tinted = (roughness, extra = {}) => std(0xffffff, roughness, { map: leafMap, ...extra });

  // Shared geometries/materials: hundreds of placements, a handful of
  // assets.  #44 keeps everything instanced; new detail is extra
  // instanced layers (caps, finials, domes), not per-item meshes.
  const trunkGeometry = new THREE.LatheGeometry([
    new THREE.Vector2(0.98, -3.2), new THREE.Vector2(0.64, -2.55),
    new THREE.Vector2(0.46, -1), new THREE.Vector2(0.37, 1.5),
    new THREE.Vector2(0.34, 3.2),
  ], 9);
  const trunkMaterial = std(0x8a5a36, 0.92);
  // B30 pine: three rounded blob tiers (no sharp cones), deep-green
  // tints, a root flare and a tiny golden top ball.
  const pineBlob = new THREE.SphereGeometry(2.9, 8, 5);
  const pineMaterial = tinted(0.9);
  const pineTints = [0x2e7d4f, 0x35955c, 0x27704a, 0x3da266];
  chunkedInstanced(group, byKind("pine"), trunkGeometry, trunkMaterial, (mesh, i, item) => {
    setInstance(mesh, i, pointFor(item, 3.2 * item.scale), item.scale, item.segment);
  }, { castShadow: true, name: "pine-trunk" });
  const pineTiers = [];
  byKind("pine").forEach((item) => {
    for (let layer = 0; layer < 3; layer++) pineTiers.push({ ...item, layer });
  });
  chunkedInstanced(group, pineTiers, pineBlob, pineMaterial, (mesh, i, item) => {
    const p = pointFor(item, (6.6 + item.layer * 2.9) * item.scale);
    const width = item.scale * (1.12 - item.layer * 0.27);
    setInstanceTransform(mesh, i, p,
      { x: width, y: item.scale * 0.78, z: width }, item.segment + item.layer);
    mesh.setColorAt(i, new THREE.Color(pineTints[(item.variant + item.layer) % pineTints.length]));
  }, { castShadow: true, name: "pine-canopy" });
  chunkedInstanced(group, byKind("pine"), new THREE.SphereGeometry(0.42, 8, 6),
    std(0xffd166, 0.35), (mesh, i, item) => {
      setInstance(mesh, i, pointFor(item, 14.6 * item.scale), item.scale, item.segment);
    }, { name: "pine-top" });

  // B31 broadleaf tree: four leaf-speckled blobs; every fourth tree is
  // a pink blossom tree so the street reads as a candy avenue.
  const canopyGeometry = new THREE.SphereGeometry(2.8, 8, 5);
  const canopyMaterial = tinted(0.88);
  const treeTints = [0x4da653, 0x5cb85e, 0x3f9e57, 0xf2a7c3];
  chunkedInstanced(group, byKind("tree"), trunkGeometry, trunkMaterial, (mesh, i, item) => {
    setInstance(mesh, i, pointFor(item, 3.1 * item.scale), item.scale, item.segment);
  }, { castShadow: true, name: "tree-trunk" });
  const blobOffsets = [[-1.6, 6.5, 0.3, 0.85], [0, 7.8, -0.2, 1.12], [1.6, 6.6, 0.25, 0.88], [0.2, 6.1, 1.3, 0.72]];
  const treeBlobs = [];
  byKind("tree").forEach((item) => {
    blobOffsets.forEach((blob, blobIndex) => treeBlobs.push({ ...item, blob, blobIndex }));
  });
  chunkedInstanced(group, treeBlobs, canopyGeometry, canopyMaterial, (mesh, i, item) => {
    const [dx, dy, dz, blobScale] = item.blob;
    const base = pointFor(item);
    setInstance(mesh, i, {
      x: base.x + (base.right.x * dx + base.forward.x * dz) * item.scale,
      y: base.y + dy * item.scale,
      z: base.z + (base.right.z * dx + base.forward.z * dz) * item.scale,
    }, item.scale * blobScale, item.segment + item.blobIndex);
    const tint = new THREE.Color(treeTints[item.variant % treeTints.length]);
    if (item.blobIndex % 2) tint.offsetHSL(0, 0, 0.035);
    mesh.setColorAt(i, tint);
  }, { castShadow: true, name: "tree-canopy" });

  // B23/B24 buildings: candy pastel walls (instance tint over the
  // facade texture), squashed dome roofs in saturated candy colours,
  // a gold finial and a little chimney on every house.
  const buildingGeometry = new THREE.BoxGeometry(1, 1, 1);
  const buildingMaterial = new THREE.MeshStandardMaterial({ map: buildingTexture(), roughness: 0.72 });
  const buildingColors = [0xffd9c2, 0xc4e3f2, 0xf9c6d8, 0xcdeac0, 0xffe3a3, 0xdccdf2, 0xffc9b8, 0xbfe8dd];
  const buildingDims = (item) => ({
    height: 14.5 + item.scale * 12.5,
    width: 13 + (item.variant % 3) * 3.5,
  });
  chunkedInstanced(group, byKind("building"), buildingGeometry, buildingMaterial, (mesh, i, item) => {
    const { height, width } = buildingDims(item);
    const p = pointFor(item, height / 2 - 0.4);
    setInstanceTransform(mesh, i, p, { x: width, y: height, z: width * 0.84 }, -p.heading);
    mesh.setColorAt(i, new THREE.Color(buildingColors[item.variant % buildingColors.length]));
  }, { castShadow: true, name: "building" });
  const roofColors = [0xe4573d, 0x1f9e8f, 0x9b5de5, 0xf2a93b, 0xef6fae, 0x3b82c4];
  const domeGeometry = new THREE.SphereGeometry(0.62, 11, 6, 0, Math.PI * 2, 0, Math.PI / 2);
  chunkedInstanced(group, byKind("building"), domeGeometry,
    std(0xffffff, 0.5), (mesh, i, item) => {
      const { height, width } = buildingDims(item);
      const p = pointFor(item, height - 0.5);
      setInstanceTransform(mesh, i, p,
        { x: width * 1.02, y: width * 0.72, z: width * 0.88 }, -p.heading);
      mesh.setColorAt(i, new THREE.Color(roofColors[item.variant % roofColors.length]));
    }, { castShadow: true, name: "building-roof" });
  chunkedInstanced(group, byKind("building"), new THREE.SphereGeometry(0.5, 8, 6),
    std(0xffd166, 0.28, { metalness: 0.35 }), (mesh, i, item) => {
      const { height, width } = buildingDims(item);
      setInstance(mesh, i, pointFor(item, height - 0.5 + width * 0.46), 1, item.segment);
    }, { name: "roof-finial" });
  chunkedInstanced(group, byKind("building"), new THREE.BoxGeometry(1.3, 3.2, 1.3),
    std(0xc4653a, 0.85), (mesh, i, item) => {
      const { height, width } = buildingDims(item);
      const base = pointFor(item);
      const side = item.variant % 2 ? 1 : -1;
      setInstanceTransform(mesh, i, {
        x: base.x + base.right.x * side * width * 0.3,
        y: base.y + height + width * 0.34,
        z: base.z + base.right.z * side * width * 0.3,
      }, { x: 1, y: 1, z: 1 }, -base.heading);
    }, { name: "building-chimney" });

  // B29 lamp: teal pole, warm glowing globe, coral cap and base.
  const lampPoleGeometry = new THREE.LatheGeometry([
    new THREE.Vector2(0.78, -4.3), new THREE.Vector2(0.56, -3.85),
    new THREE.Vector2(0.27, -3.3), new THREE.Vector2(0.18, 0),
    new THREE.Vector2(0.15, 4.3),
  ], 9);
  const lampPoleMaterial = std(0x1f6f6b, 0.45, { metalness: 0.25 });
  chunkedInstanced(group, byKind("lamp"), lampPoleGeometry, lampPoleMaterial, (mesh, i, item) => {
    setInstance(mesh, i, pointFor(item, 4.3), 1, item.segment);
  }, { castShadow: true, name: "lamp-pole" });
  chunkedInstanced(group, byKind("lamp"), new THREE.SphereGeometry(0.78, 9, 7),
    new THREE.MeshStandardMaterial({
      color: 0xfff3c4, emissive: 0xffc95e, emissiveIntensity: 0.85, roughness: 0.25,
    }), (mesh, i, item) => {
      setInstance(mesh, i, pointFor(item, 9.15), 1, item.segment);
    }, { name: "lamp-head" });
  chunkedInstanced(group, byKind("lamp"), new THREE.ConeGeometry(1.05, 0.85, 8),
    std(0xe4573d, 0.5), (mesh, i, item) => {
      setInstance(mesh, i, pointFor(item, 10.05), 1, item.segment);
    }, { name: "lamp-cap" });

  // B32 palm: ringed leaning trunk, drooping frond blobs, coconuts.
  const palmTrunkMaterial = std(0xb08954, 0.92, {
    map: stripesTexture(["#b08954", "#8a6a42"], 7, true),
  });
  chunkedInstanced(group, byKind("palm"), trunkGeometry, palmTrunkMaterial, (mesh, i, item) => {
    const p = pointFor(item, 4.6 * item.scale);
    setInstanceTransform(mesh, i, p, { x: item.scale * 0.72, y: item.scale * 1.55, z: item.scale * 0.72 },
      -p.heading, Math.sign(item.offset) * 0.16);
  }, { castShadow: true, name: "palm-trunk" });
  const frondGeometry = new THREE.SphereGeometry(1, 6, 4);
  const frondMaterial = tinted(0.85);
  const frondTints = [0x2fae62, 0x3cbf72, 0x27985a];
  const palmFronds = [];
  byKind("palm").forEach((item) => {
    for (let frond = 0; frond < 7; frond++) palmFronds.push({ ...item, frond });
  });
  chunkedInstanced(group, palmFronds, frondGeometry, frondMaterial, (mesh, i, item) => {
    const base = pointFor(item, 10.3 * item.scale, item.offset - Math.sign(item.offset) * 0.07);
    const angle = item.frond / 7 * Math.PI * 2 + item.segment;
    const p = {
      x: base.x + Math.cos(angle) * 2.5 * item.scale,
      y: base.y - 0.55 * item.scale,
      z: base.z + Math.sin(angle) * 2.5 * item.scale,
    };
    setInstanceTransform(mesh, i, p,
      { x: 3.4 * item.scale, y: 0.5 * item.scale, z: 1.05 * item.scale },
      -angle, -0.38);
    mesh.setColorAt(i, new THREE.Color(frondTints[(item.variant + item.frond) % frondTints.length]));
  }, { castShadow: true, name: "palm-frond" });
  chunkedInstanced(group, byKind("palm"), new THREE.SphereGeometry(0.52, 10, 8),
    std(0x8a5a2b, 0.8), (mesh, i, item) => {
      const base = pointFor(item, 9.7 * item.scale, item.offset - Math.sign(item.offset) * 0.07);
      setInstance(mesh, i, {
        x: base.x + base.right.x * 0.55 * item.scale,
        y: base.y,
        z: base.z + base.right.z * 0.55 * item.scale,
      }, item.scale, item.segment);
    }, { name: "palm-coconut" });

  // B33 cactus: smooth ribbed green, arms, a pink flower on top.
  const cactusMaterial = std(0xffffff, 0.72, {
    map: stripesTexture(["#43a866", "#358a52", "#4cb877", "#358a52"], 3),
  });
  chunkedInstanced(group, byKind("cactus"), new THREE.CapsuleGeometry(0.78, 4.8, 4, 8), cactusMaterial, (mesh, i, item) => {
    setInstance(mesh, i, pointFor(item, 3.2 * item.scale), item.scale, item.segment);
  }, { castShadow: true, name: "cactus" });
  const cactusArms = [];
  byKind("cactus").forEach((item) => {
    for (const sideSign of [-1, 1]) cactusArms.push({ ...item, sideSign });
  });
  chunkedInstanced(group, cactusArms, new THREE.CapsuleGeometry(0.44, 2.2, 3, 8), cactusMaterial, (mesh, i, item) => {
    const base = pointFor(item);
    setInstance(mesh, i, {
      x: base.x + base.right.x * item.sideSign * 1.12 * item.scale,
      y: base.y + 3.8 * item.scale,
      z: base.z + base.right.z * item.sideSign * 1.12 * item.scale,
    }, item.scale, item.segment + item.sideSign);
  }, { castShadow: true, name: "cactus-arm" });
  chunkedInstanced(group, byKind("cactus"), new THREE.SphereGeometry(0.55, 8, 6),
    std(0xff8fab, 0.55), (mesh, i, item) => {
      const p = pointFor(item, 6.55 * item.scale);
      setInstanceTransform(mesh, i, p,
        { x: item.scale, y: item.scale * 0.62, z: item.scale }, item.segment);
    }, { name: "cactus-flower" });

  // B41 dune / B40 mountain / B39 rock / B42 buoy.
  chunkedInstanced(group, byKind("dune"), new THREE.SphereGeometry(1, 10, 7),
    std(0xffffff, 1, { map: gradientTexture("#f8d69a", "#e0aa5e") }), (mesh, i, item) => {
      const p = pointFor(item, -1.2);
      setInstanceTransform(mesh, i, p, { x: 34 * item.scale, y: 7.5 * item.scale, z: 20 * item.scale }, -p.heading);
    }, { name: "dune" });
  chunkedInstanced(group, byKind("mountain"), new THREE.ConeGeometry(1, 1, 10),
    std(0xffffff, 1, { map: gradientTexture("#8fb8a8", "#4f7d68") }), (mesh, i, item) => {
      const p = pointFor(item, 18 * item.scale - 3);
      setInstanceTransform(mesh, i, p, { x: 38 * item.scale, y: 40 * item.scale, z: 34 * item.scale }, item.segment * 0.31);
    }, { name: "mountain" });
  chunkedInstanced(group, byKind("mountain"), new THREE.ConeGeometry(1, 1, 10),
    std(0xffffff, 0.85), (mesh, i, item) => {
      const p = pointFor(item, 32 * item.scale - 3);
      setInstanceTransform(mesh, i, p, { x: 12.5 * item.scale, y: 13 * item.scale, z: 11 * item.scale }, item.segment * 0.31);
    }, { name: "mountain-snow" });
  const rockTints = [0xa8a29a, 0x9a938c, 0xb5aa9c, 0x8f9a94];
  chunkedInstanced(group, byKind("rock"), new THREE.DodecahedronGeometry(1.6, 0),
    std(0xffffff, 0.95, { flatShading: true }), (mesh, i, item) => {
      setInstanceTransform(mesh, i, pointFor(item, 0.85 * item.scale),
        { x: item.scale, y: item.scale * 0.82, z: item.scale }, item.segment * 0.43);
      mesh.setColorAt(i, new THREE.Color(rockTints[item.variant % rockTints.length]));
    }, { castShadow: true, name: "rock" });
  chunkedInstanced(group, byKind("buoy"), new THREE.CylinderGeometry(0.85, 1.2, 2.6, 10),
    std(0xffffff, 0.5, { map: stripesTexture(["#e4573d", "#fff3da", "#e4573d", "#fff3da"], 1, true) }),
    (mesh, i, item) => {
      setInstance(mesh, i, pointFor(item, -1.7), item.scale, item.segment);
    }, { name: "buoy" });
  chunkedInstanced(group, byKind("buoy"), new THREE.SphereGeometry(0.55, 8, 6),
    std(0xffd166, 0.35), (mesh, i, item) => {
      setInstance(mesh, i, pointFor(item, -0.15), item.scale, item.segment);
    }, { name: "buoy-top" });

  // B22 signpost: wooden pole with ball top, toon candy board
  // (white face texture, per-instance pastel tint, dark text).
  chunkedInstanced(group, byKind("signpost"), lampPoleGeometry, std(0x8a5a36, 0.9), (mesh, i, item) => {
    setInstanceTransform(mesh, i, pointFor(item, 3.4), { x: 0.9, y: 0.8, z: 0.9 }, item.segment);
  }, { castShadow: true, name: "signpost-pole" });
  chunkedInstanced(group, byKind("signpost"), new THREE.SphereGeometry(0.42, 8, 6),
    std(0xe4573d, 0.45), (mesh, i, item) => {
      setInstance(mesh, i, pointFor(item, 7.55), 1, item.segment);
    }, { name: "signpost-finial" });
  chunkedInstanced(group, byKind("signpost"), new THREE.BoxGeometry(5.2, 1.8, 0.28),
    toonMaterial({ map: textTexture("蜗牛赛道 ›", "#ffffff", "#4a2c04") }), (mesh, i, item) => {
      const p = pointFor(item, 6.35);
      setInstanceTransform(mesh, i, p, { x: 1, y: 1, z: 1 }, -p.heading);
      mesh.setColorAt(i, new THREE.Color([0xffd166, 0x9fe3c0, 0xf9c6d8, 0xa9d6f5][item.variant % 4]));
    }, { castShadow: true, name: "signpost-board" });

  // B25/B26 spectator stand: candy steps, striped scalloped awning
  // on teal poles, bunting along the front.  Crowd itself is P08.
  const stepColors = [0xf6e3c5, 0xf9c6d8, 0xbfe8dd];
  for (let step = 0; step < 3; step++) {
    chunkedInstanced(group, byKind("spectator-stand"), buildingGeometry,
      std(stepColors[step], 0.8), (mesh, i, item) => {
        const p = pointFor(item, 1.2 + step * 1.55, item.offset + Math.sign(item.offset) * step * 0.055);
        setInstanceTransform(mesh, i, p, { x: 3.2, y: 2.4 + step * 0.7, z: 22 }, -p.heading);
      }, { castShadow: true, name: "spectator-stand" });
  }
  chunkedInstanced(group, byKind("spectator-stand"), buildingGeometry,
    std(0xfff3da, 0.8), (mesh, i, item) => {
      const p = pointFor(item, 0.55, item.offset - Math.sign(item.offset) * 0.085);
      setInstanceTransform(mesh, i, p, { x: 0.7, y: 1.1, z: 22.4 }, -p.heading);
    }, { name: "spectator-stand" });
  const awningGeometry = new THREE.CylinderGeometry(4.0, 4.0, 24, 10, 1, true, Math.PI / 2, Math.PI);
  chunkedInstanced(group, byKind("spectator-stand"), awningGeometry,
    std(0xffffff, 0.62, {
      map: stripesTexture(["#e4573d", "#fff3da"], 12, true),
      side: THREE.DoubleSide,
    }), (mesh, i, item) => {
      const p = pointFor(item, 9.2, item.offset + Math.sign(item.offset) * 0.09);
      // Half-cylinder axis along the stand, dome opening downwards.
      setInstanceTransform(mesh, i, p, { x: 1, y: 1, z: 1 },
        -p.heading, 0, Math.PI / 2);
    }, { castShadow: true, name: "spectator-roof" });
  const standPoles = [];
  byKind("spectator-stand").forEach((item) => {
    for (const along of [-10.5, 10.5]) standPoles.push({ ...item, along });
  });
  chunkedInstanced(group, standPoles, lampPoleGeometry,
    lampPoleMaterial, (mesh, i, item) => {
      const base = pointFor(item, 4.75, item.offset - Math.sign(item.offset) * 0.1);
      setInstance(mesh, i, {
        x: base.x + base.forward.x * item.along,
        y: base.y,
        z: base.z + base.forward.z * item.along,
      }, 1.1, item.segment);
    }, { castShadow: true, name: "stand-pole" });
  const standFlags = [];
  byKind("spectator-stand").forEach((item) => {
    for (let n = 0; n < 9; n++) standFlags.push({ ...item, flagIndex: n });
  });
  chunkedInstanced(group, standFlags, new THREE.ConeGeometry(0.8, 1.9, 4),
    std(0xffffff, 0.6, { flatShading: true }), (mesh, i, item) => {
      const along = (item.flagIndex - 4) * 2.55;
      const base = pointFor(item, 8.15, item.offset - Math.sign(item.offset) * 0.1);
      setInstanceTransform(mesh, i, {
        x: base.x + base.forward.x * along,
        y: base.y - Math.abs(item.flagIndex - 4) * -0.12,
        z: base.z + base.forward.z * along,
      }, { x: 1, y: 1, z: 0.32 }, -base.heading, Math.PI);
      mesh.setColorAt(i, new THREE.Color(
        [0xe4573d, 0xffd166, 0x2ec4b6, 0xef6fae, 0x3b82c4][item.flagIndex % 5]));
    }, { name: "stand-bunting" });

  // P08 (#43): spectators are little people now, not coloured balls --
  // capsule bodies in bright clothes, skin-tone heads, hair caps and
  // raised cheering arms on every third fan.  Still fully instanced.
  const crowd = [];
  byKind("spectator-stand").forEach((item) => {
    for (let n = 0; n < 30; n++) crowd.push({ ...item, crowdIndex: n });
  });
  const crowdPoint = (item, lift) => {
    const row = Math.floor(item.crowdIndex / 10);
    const along = (item.crowdIndex % 10 - 4.5) * 2.05;
    const base = pointFor(item, lift + row * 1.55,
      item.offset + Math.sign(item.offset) * row * 0.055);
    return {
      x: base.x + base.forward.x * along,
      y: base.y,
      z: base.z + base.forward.z * along,
      heading: base.heading,
      right: base.right,
      forward: base.forward,
    };
  };
  const crowdMaterial = (roughness) => {
    const mat = std(0xffffff, roughness);
    if (characterEnvTexture) mat.envMap = characterEnvTexture;
    mat.envMapIntensity = 0.55;
    return mat;
  };
  const clothes = [0xe85d3f, 0x3b82c4, 0xf2c14e, 0x55a868, 0xef6fae, 0x9b5de5, 0x2ec4b6, 0xf08c2e];
  const skins = [0xffd9b3, 0xf2b98a, 0xc68642, 0x8d5524, 0xffe0bd];
  const hairs = [0x2b2118, 0x5a3a1e, 0x8a5a2b, 0xd9a441, 0x777777, 0xb23a48];
  chunkedInstanced(group, crowd, new THREE.CapsuleGeometry(0.46, 0.78, 4, 10),
    crowdMaterial(0.62), (mesh, i, item) => {
      const p = crowdPoint(item, 3.42);
      setInstance(mesh, i, p, 1.12, item.segment + item.crowdIndex);
      mesh.setColorAt(i, new THREE.Color(clothes[(item.crowdIndex + item.segment) % clothes.length]));
    }, { name: "spectator-crowd" });
  chunkedInstanced(group, crowd, new THREE.SphereGeometry(0.47, 14, 11),
    crowdMaterial(0.48), (mesh, i, item) => {
      const p = crowdPoint(item, 4.48);
      setInstance(mesh, i, p, 1.12, item.segment + item.crowdIndex);
      mesh.setColorAt(i, new THREE.Color(skins[(item.crowdIndex * 3 + item.segment) % skins.length]));
    }, { name: "spectator-head" });
  chunkedInstanced(group, crowd, new THREE.SphereGeometry(0.5, 14, 9, 0, Math.PI * 2, 0, Math.PI * 0.58),
    crowdMaterial(0.58), (mesh, i, item) => {
      const p = crowdPoint(item, 4.6);
      // Hair cap tilted slightly back so faces stay visible.
      setInstanceTransform(mesh, i, p, { x: 1.12, y: 1.05, z: 1.12 },
        -p.heading, 0, -0.28);
      mesh.setColorAt(i, new THREE.Color(hairs[(item.crowdIndex * 5 + item.segment) % hairs.length]));
    }, { name: "spectator-hair" });
  const cheering = crowd.filter((item) => item.crowdIndex % 3 === 0);
  for (const sideSign of [-1, 1]) {
    chunkedInstanced(group, cheering, new THREE.CapsuleGeometry(0.15, 0.85, 3, 8),
      crowdMaterial(0.55), (mesh, i, item) => {
        const base = crowdPoint(item, 4.25);
        const p = {
          x: base.x + base.right.x * sideSign * 0.72,
          y: base.y,
          z: base.z + base.right.z * sideSign * 0.72,
        };
        setInstanceTransform(mesh, i, p, { x: 1, y: 1, z: 1 },
          -base.heading, sideSign * 0.65);
        mesh.setColorAt(i, new THREE.Color(skins[(item.crowdIndex * 3 + item.segment) % skins.length]));
      }, { name: "spectator-arm" });
  }


  // B27/B28 open rock tunnel: warm stone arches with a coral trim
  // ring and gold keystone, stone-block side walls with light slots
  // so the follow camera and road stay readable.
  const tunnelMaterial = std(0xffffff, 0.95, { map: stoneTexture() });
  chunkedInstanced(group, byKind("tunnel-arch"), new THREE.TorusGeometry(27, 2.5, 7, 20, Math.PI), tunnelMaterial, (mesh, i, item) => {
    const p = pointFor(item, 0.4);
    setInstanceTransform(mesh, i, p, { x: 1, y: 0.82, z: 1 }, -p.heading);
    mesh.setColorAt(i, new THREE.Color([0xf2e2c8, 0xe8d3b0, 0xf7ead2][item.variant % 3]));
  }, { castShadow: true, name: "tunnel-arch" });
  chunkedInstanced(group, byKind("tunnel-arch"), new THREE.TorusGeometry(27, 0.55, 5, 20, Math.PI),
    std(0xe4573d, 0.55), (mesh, i, item) => {
      const p = pointFor(item, 0.4);
      const front = {
        x: p.x - p.forward.x * 2.35,
        y: p.y,
        z: p.z - p.forward.z * 2.35,
      };
      setInstanceTransform(mesh, i, front, { x: 1, y: 0.82, z: 1 }, -p.heading);
    }, { name: "tunnel-trim" });
  chunkedInstanced(group, byKind("tunnel-arch"), new THREE.SphereGeometry(1.5, 10, 7),
    std(0xffd166, 0.3, { metalness: 0.3 }), (mesh, i, item) => {
      const p = pointFor(item, 0.4 + 27 * 0.82);
      setInstance(mesh, i, p, 1, item.segment);
    }, { name: "tunnel-keystone" });
  const tunnelWalls = [];
  // Only the formal track's tunnel zone gets tunnel walls; long
  // level tracks (level 2 city, 1900 segments) must not inherit
  // them at segments 892-1004.
  const hasTunnelZone = (race.SCENERY_ZONES || [])
    .some((zone) => zone.id === "tunnel-festival");
  for (let segment = 892; hasTunnelZone && segment <= 1004 && segment < race.SEGMENTS.length; segment += 4) {
    for (const offset of [-1.48, 1.48]) tunnelWalls.push({ segment, offset, scale: 1, variant: segment % 3, zone: "tunnel-festival" });
  }
  chunkedInstanced(group, tunnelWalls, buildingGeometry, tunnelMaterial, (mesh, i, item) => {
    const p = pointFor(item, 6.2);
    setInstanceTransform(mesh, i, p, { x: 2.6, y: 13.5, z: 8.4 }, -p.heading);
    mesh.setColorAt(i, new THREE.Color([0xe9d8bc, 0xdcc7a4, 0xf2e4c9][item.variant]));
  }, { castShadow: true, name: "tunnel-wall" });
  chunkedInstanced(group, tunnelWalls, buildingGeometry, std(0x7ac74f, 0.9), (mesh, i, item) => {
    const p = pointFor(item, 13.35);
    setInstanceTransform(mesh, i, p, { x: 3.1, y: 1.1, z: 8.6 }, -p.heading);
  }, { name: "tunnel-wall" });

  return { group, sceneryPlan };
}

// B17/B18: cream rounded posts with coral ball caps and glossy
// coral/cream rails; narrow cliff stretches keep posts only (#27).
function buildGuardrails(world, race) {
  const group = new THREE.Group();
  const posts = [];
  const rails = [];
  for (let segment = 4; segment < race.SEGMENTS.length - 4; segment += 4) {
    for (const side of [-1, 1]) {
      const seg = race.SEGMENTS[segment];
      if (side > 0 && seg.shortcut) continue;
      if (segment >= 892 && segment <= 1004
        && (race.SCENERY_ZONES || []).some((z) => z.id === "tunnel-festival")) continue; // tunnel walls instead
      const narrow = seg.narrowAmount > 0.25;
      const offset = side * (narrow ? seg.roadHalfWidth + 0.14 : 1.24);
      const item = { segment, offset, scale: 1, variant: Math.floor(segment / 4) % 2, zone: "" };
      posts.push(item);
      if (!narrow) rails.push(item);
    }
  }
  const pointFor = (item, lift) => world.pointAt(item.segment * race.SEGMENT_LENGTH, item.offset, lift);
  chunkedInstanced(group, posts, new THREE.CylinderGeometry(0.3, 0.38, 1.7, 10),
    new THREE.MeshStandardMaterial({ color: 0xfff3da, roughness: 0.5 }), (mesh, i, item) => {
      const p = pointFor(item, 0.85);
      setInstanceTransform(mesh, i, p, { x: 1, y: 1, z: 1 }, -p.heading);
    }, { name: "guardrail-post" });
  chunkedInstanced(group, posts, new THREE.SphereGeometry(0.42, 8, 6),
    new THREE.MeshStandardMaterial({ color: 0xe4573d, roughness: 0.42 }), (mesh, i, item) => {
      setInstance(mesh, i, pointFor(item, 1.82), 1, item.segment);
    }, { name: "guardrail-cap" });
  chunkedInstanced(group, rails, new THREE.BoxGeometry(0.3, 0.58, 8.35),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.32 }), (mesh, i, item) => {
      const before = world.pointAt(item.segment * race.SEGMENT_LENGTH, item.offset, 1.28);
      const after = world.pointAt((item.segment + 4) * race.SEGMENT_LENGTH, item.offset, 1.28);
      const p = world.pointAt((item.segment + 2) * race.SEGMENT_LENGTH, item.offset, 1.28);
      const horizontal = Math.hypot(after.x - before.x, after.z - before.z);
      const pitch = Math.atan2(after.y - before.y, horizontal);
      setInstanceTransform(mesh, i, p, { x: 1, y: 1, z: 1 }, -p.heading, 0, pitch);
      mesh.setColorAt(i, new THREE.Color(item.variant ? 0xe4573d : 0xfff3da));
    }, { name: "guardrail-rail" });
  return group;
}

// B19/B20: toon danger boards with white border and bold chevrons,
// teal poles with a coral ball top.  Red stays danger-only (#41).
function buildDangerSigns(world, race, track3d) {
  const group = new THREE.Group();
  const markers = track3d.createSceneryMarkers(race);
  const poleMaterial = new THREE.MeshStandardMaterial({ color: 0x1f6f6b, roughness: 0.5 });
  const capMaterial = new THREE.MeshStandardMaterial({ color: 0xe4573d, roughness: 0.45 });
  const textures = {
    "-1": textTexture("‹‹‹", "#d63a2a"),
    "1": textTexture("›››", "#d63a2a"),
  };
  const narrowTexture = textTexture("窄路悬崖", "#d63a2a");
  const addSign = (sign, texture, width, name) => {
    const point = world.pointAt(sign.segment * race.SEGMENT_LENGTH, sign.offset);
    const holder = new THREE.Group();
    holder.position.set(point.x, point.y, point.z);
    holder.rotation.y = -point.heading;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.24, 5.6, 10), poleMaterial);
    pole.position.y = 2.8;
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.4, 8, 6), capMaterial);
    cap.position.y = 7.55;
    const board = new THREE.Mesh(
      new THREE.BoxGeometry(width, 2.5, 0.32),
      toonMaterial({ map: texture }),
    );
    board.position.y = 6.15;
    board.castShadow = true;
    board.name = name;
    holder.add(pole, cap, board);
    group.add(holder);
  };
  for (const sign of markers.narrowSigns || []) addSign(sign, narrowTexture, 7.8, "narrow-sign");
  for (const sign of markers.dangerSigns) {
    addSign(sign, textures[String(sign.direction)], 6.6, "danger-sign");
  }
  return group;
}

// Legacy garden sprites (B21/B31/B34-B38): same placement data from
// race.js decorate(), rebuilt as cute multi-part instanced props.
function buildScenery(world, race, track3d) {
  const group = new THREE.Group();
  const sprites = [];
  race.SEGMENTS.forEach((segment) => {
    const zone = track3d.zoneAt(segment.index, race.SCENERY_ZONES).id;
    segment.sprites.forEach((sprite) => {
      if (sprite.kind === "sign") sprites.push({ segment, sprite });
      else if ((zone === "mountain" || zone === "tunnel-festival")
        && ["bush", "mushroom", "flower", "pot", "post"].includes(sprite.kind)) {
        sprites.push({ segment, sprite });
      }
    });
  });
  const byKind = (kind) => sprites.filter(({ sprite }) => sprite.kind === kind);
  const leafMap = grassTexture();
  const std = (color, roughness = 0.88, extra = {}) =>
    new THREE.MeshStandardMaterial({ color, roughness, ...extra });

  // Chunked instancing lets frustum culling skip most of the track.
  function addInstanced(items, geometry, material, place, name, castShadow = false) {
    const chunks = new Map();
    for (const item of items) {
      const key = Math.floor(item.segment.index / 72);
      if (!chunks.has(key)) chunks.set(key, []);
      chunks.get(key).push(item);
    }
    for (const chunk of chunks.values()) {
      const mesh = new THREE.InstancedMesh(geometry, material, chunk.length);
      chunk.forEach((item, i) => place(mesh, i, item));
      mesh.castShadow = castShadow;
      mesh.name = name;
      mesh.userData.segmentRange = [chunk[0].segment.index, chunk[chunk.length - 1].segment.index];
      if (mesh.computeBoundingSphere) mesh.computeBoundingSphere();
      group.add(mesh);
    }
  }
  const basePoint = ({ segment, sprite }) =>
    world.pointAt(segment.index * race.SEGMENT_LENGTH, sprite.offset);

  // B34 bush: two leafy blobs with tiny blossom dots.
  const bushMaterial = std(0xffffff, 0.9, { map: leafMap });
  const bushTints = [0x3f9e57, 0x4da653, 0x35955c, 0x5cb85e];
  const bushBlobs = [];
  byKind("bush").forEach((item) => {
    [[0, 1.05, 0, 1], [0.95, 0.8, 0.35, 0.72]].forEach((blob, blobIndex) =>
      bushBlobs.push({ ...item, blob, blobIndex }));
  });
  addInstanced(bushBlobs, new THREE.SphereGeometry(1.7, 8, 5), bushMaterial,
    (mesh, i, item) => {
      const [dx, dy, dz, blobScale] = item.blob;
      const base = basePoint(item);
      const scale = item.sprite.scale;
      setInstance(mesh, i, {
        x: base.x + (base.right.x * dx + base.forward.x * dz) * scale,
        y: base.y + dy * scale,
        z: base.z + (base.right.z * dx + base.forward.z * dz) * scale,
      }, scale * blobScale, item.segment.index + item.blobIndex);
      mesh.setColorAt(i, new THREE.Color(bushTints[item.sprite.tint % bushTints.length]));
    }, "bush", true);
  const bushFlowers = [];
  byKind("bush").forEach((item) => {
    for (let n = 0; n < 4; n++) bushFlowers.push({ ...item, flowerIndex: n });
  });
  addInstanced(bushFlowers, new THREE.SphereGeometry(0.24, 8, 6), std(0xffffff, 0.55),
    (mesh, i, item) => {
      const base = basePoint(item);
      const scale = item.sprite.scale;
      const angle = item.flowerIndex * 1.7 + item.segment.index;
      setInstance(mesh, i, {
        x: base.x + Math.cos(angle) * 1.35 * scale,
        y: base.y + (1.55 + (item.flowerIndex % 2) * 0.55) * scale,
        z: base.z + Math.sin(angle) * 1.35 * scale,
      }, scale, angle);
      mesh.setColorAt(i, new THREE.Color(
        [0xff8fab, 0xffd166, 0xffffff, 0xff6f61][item.flowerIndex % 4]));
    }, "bush-flower");

  // B35 mushroom: cream stem, red spotted dome cap.
  const capTexture = canvasTexture(256, 128, (ctx, w, h) => {
    ctx.fillStyle = "#e4573d";
    ctx.fillRect(0, 0, w, h);
    const rand = seededRand(5150);
    ctx.fillStyle = "#fff6e0";
    for (let i = 0; i < 26; i++) {
      ctx.beginPath();
      ctx.arc(rand() * w, rand() * h, 5 + rand() * 11, 0, Math.PI * 2);
      ctx.fill();
    }
  }, 2, 1);
  addInstanced(byKind("mushroom"), new THREE.CapsuleGeometry(0.52, 1.15, 5, 10),
    std(0xfff0d6, 0.75), (mesh, i, item) => {
      const base = basePoint(item);
      setInstance(mesh, i, { ...base, y: base.y + 0.95 * item.sprite.scale },
        item.sprite.scale, item.segment.index);
    }, "mushroom-stem");
  addInstanced(byKind("mushroom"),
    new THREE.SphereGeometry(1.6, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2),
    std(0xffffff, 0.5, { map: capTexture }), (mesh, i, item) => {
      const base = basePoint(item);
      const scale = item.sprite.scale;
      setInstanceTransform(mesh, i, { ...base, y: base.y + 1.72 * scale },
        { x: scale, y: scale * 0.78, z: scale }, item.segment.index * 0.37);
    }, "mushroom-cap", true);

  // B36 flower: green stem, petal disc and golden centre.
  addInstanced(byKind("flower"), new THREE.CylinderGeometry(0.09, 0.13, 1.9, 7),
    std(0x3f9e57, 0.85), (mesh, i, item) => {
      const base = basePoint(item);
      setInstance(mesh, i, { ...base, y: base.y + 0.95 * item.sprite.scale },
        item.sprite.scale, item.segment.index);
    }, "flower-stem");
  const petalTints = [0xff8fab, 0xc39bd3, 0xffffff, 0xffa26b];
  addInstanced(byKind("flower"), new THREE.SphereGeometry(0.78, 8, 5),
    std(0xffffff, 0.6), (mesh, i, item) => {
      const base = basePoint(item);
      const scale = item.sprite.scale;
      setInstanceTransform(mesh, i, { ...base, y: base.y + 2.0 * scale },
        { x: scale, y: scale * 0.42, z: scale }, item.segment.index);
      mesh.setColorAt(i, new THREE.Color(petalTints[item.sprite.tint % petalTints.length]));
    }, "flower-petals");
  addInstanced(byKind("flower"), new THREE.SphereGeometry(0.34, 8, 6),
    std(0xffd166, 0.55), (mesh, i, item) => {
      const base = basePoint(item);
      setInstance(mesh, i, { ...base, y: base.y + 2.22 * item.sprite.scale },
        item.sprite.scale, item.segment.index);
    }, "flower-center");

  // B37 pot: terracotta pot with rim, leafy plant and one blossom.
  addInstanced(byKind("pot"), new THREE.CylinderGeometry(1.18, 0.82, 1.7, 14),
    std(0xc4653a, 0.85), (mesh, i, item) => {
      const base = basePoint(item);
      setInstance(mesh, i, { ...base, y: base.y + 0.85 * item.sprite.scale },
        item.sprite.scale, item.segment.index);
    }, "pot");
  addInstanced(byKind("pot"), new THREE.CylinderGeometry(1.32, 1.32, 0.42, 14),
    std(0xd97b4a, 0.85), (mesh, i, item) => {
      const base = basePoint(item);
      setInstance(mesh, i, { ...base, y: base.y + 1.78 * item.sprite.scale },
        item.sprite.scale, item.segment.index);
    }, "pot");
  addInstanced(byKind("pot"), new THREE.SphereGeometry(1.05, 8, 5), bushMaterial,
    (mesh, i, item) => {
      const base = basePoint(item);
      setInstance(mesh, i, { ...base, y: base.y + 2.55 * item.sprite.scale },
        item.sprite.scale, item.segment.index);
      mesh.setColorAt(i, new THREE.Color(bushTints[item.sprite.tint % bushTints.length]));
    }, "pot-plant", true);

  // B38 garden fence pickets hugging the road in garden zones:
  // cream picket, coral ball cap, matching the guardrail palette.
  addInstanced(byKind("post"), new THREE.BoxGeometry(0.52, 1.55, 0.52),
    std(0xfff3da, 0.65), (mesh, i, item) => {
      const base = basePoint(item);
      setInstanceTransform(mesh, i, { ...base, y: base.y + 0.78 },
        { x: 1, y: 1, z: 1 }, -base.heading);
    }, "post");
  addInstanced(byKind("post"), new THREE.SphereGeometry(0.4, 8, 6),
    std(0xe4573d, 0.45), (mesh, i, item) => {
      const base = basePoint(item);
      setInstance(mesh, i, { ...base, y: base.y + 1.68 }, 1, item.segment.index);
    }, "post-cap");

  // B21 roadside text boards: toon butter-yellow board, wooden pole.
  for (const { segment, sprite } of byKind("sign")) {
    const point = world.pointAt(segment.index * race.SEGMENT_LENGTH, sprite.offset);
    const sign = new THREE.Group();
    sign.position.set(point.x, point.y, point.z);
    sign.rotation.y = -point.heading;
    const post = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.26, 5.4, 10),
      std(0x8a5a36, 0.9),
    );
    post.position.y = 2.7;
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.4, 8, 6), std(0xe4573d, 0.45));
    cap.position.y = 7.35;
    const board = new THREE.Mesh(
      new THREE.BoxGeometry(7.6, 2.6, 0.3),
      toonMaterial({ map: textTexture(sprite.text || "", "#ffcf4d", "#4a2c04") }),
    );
    board.position.y = 5.85;
    board.castShadow = true;
    board.name = "sign-board";
    sign.add(post, cap, board);
    group.add(sign);
  }
  return group;
}

// B43/B44 distant layer: hazy gradient hills, puffy clouds and a
// few striped festival balloons.  Quiet colours (#41: background
// stays calmer than the race), fog does the rest.
function buildBackdrop(world) {
  const group = new THREE.Group();
  const xs = world.points.map((p) => p.x);
  const zs = world.points.map((p) => p.z);
  const centerX = (Math.min(...xs) + Math.max(...xs)) / 2;
  const centerZ = (Math.min(...zs) + Math.max(...zs)) / 2;
  const hills = new THREE.InstancedMesh(
    new THREE.ConeGeometry(1, 1, 10),
    new THREE.MeshStandardMaterial({
      map: gradientTexture("#a8c8b8", "#6f9a86"), roughness: 1,
    }),
    18,
  );
  hills.name = "backdrop-hills";
  const hillTints = [0xffffff, 0xd8e6f2, 0xcfe4d8, 0xe4dcf2];
  for (let i = 0; i < 18; i++) {
    const angle = i / 18 * Math.PI * 2;
    const radius = 1320 + (i % 4) * 150;
    setInstance(hills, i, {
      x: centerX + Math.cos(angle) * radius,
      y: 18,
      z: centerZ + Math.sin(angle) * radius,
    }, 330 + (i % 3) * 80, angle, 150 + (i % 5) * 26);
    hills.setColorAt(i, new THREE.Color(hillTints[i % hillTints.length]));
  }
  group.add(hills);
  const puffs = new THREE.InstancedMesh(
    new THREE.SphereGeometry(1, 6, 4),
    new THREE.MeshStandardMaterial({
      color: 0xffffff, roughness: 1, transparent: true, opacity: 0.96,
      emissive: 0xfff2e0, emissiveIntensity: 0.35,
    }),
    110,
  );
  puffs.name = "cloud-puffs";
  let puffIndex = 0;
  for (let i = 0; i < 22; i++) {
    const angle = i * 2.399;
    const radius = 520 + (i % 6) * 120;
    const cx = centerX + Math.cos(angle) * radius;
    const cy = 155 + (i % 4) * 22;
    const cz = centerZ + Math.sin(angle) * radius;
    const blobs = [[-26, 0, 15], [-9, 5, 21], [10, 7, 24], [27, 1, 16], [2, -4, 18]];
    for (const [dx, dy, scale] of blobs) {
      setInstance(puffs, puffIndex++, {
        x: cx + dx, y: cy + dy, z: cz,
      }, scale, angle, scale * 0.52);
    }
  }
  group.add(puffs);
  const balloonStripes = [
    stripesTexture(["#e4573d", "#fff3da"], 8),
    stripesTexture(["#3b82c4", "#fff3da"], 8),
    stripesTexture(["#ef6fae", "#fff3da"], 8),
  ];
  balloonStripes.forEach((map, i) => {
    const angle = i * 2.2 + 0.7;
    const balloon = new THREE.Group();
    balloon.name = "backdrop-balloon";
    const envelope = new THREE.Mesh(
      new THREE.SphereGeometry(17, 14, 10),
      new THREE.MeshStandardMaterial({ map, roughness: 0.55 }),
    );
    envelope.scale.set(1, 1.12, 1);
    const basket = new THREE.Mesh(
      new THREE.BoxGeometry(7, 6, 7),
      new THREE.MeshStandardMaterial({ color: 0x8a5a36, roughness: 0.9 }),
    );
    basket.position.y = -24;
    balloon.add(envelope, basket);
    balloon.position.set(
      centerX + Math.cos(angle) * 640,
      215 + i * 26,
      centerZ + Math.sin(angle) * 640,
    );
    group.add(balloon);
  });
  return group;
}

function buildTrackMeshes(world, race, track3d) {
  const group = new THREE.Group();

  const roadMaterial = new THREE.MeshStandardMaterial({ map: roadTexture(), roughness: 0.74 });
  // B07 cliff face: warm layered stone instead of a flat brown wall.
  const cliffMaterial = new THREE.MeshStandardMaterial({
    map: stoneTexture("#c9a87e", "#9a7a52", "#e3c69c"),
    roughness: 1, side: THREE.DoubleSide,
  });
  const chunkRows = 128;
  for (const zone of race.SCENERY_ZONES || track3d.SCENERY_ZONES) {
    const terrainMaterial = new THREE.MeshStandardMaterial({ map: groundTexture(zone), roughness: 1 });
    const shoulderMaterial = new THREE.MeshStandardMaterial({ color: zone.shoulder, roughness: 0.92 });
    const offsets = zone.id === "coast" ? [-2.35, -1.3, 1.3, 2.35]
      : zone.id === "city" ? [-4.6, -1.3, 1.3, 4.6]
        : [-5.2, -2.4, -1.3, 1.3, 2.4, 5.2];
    const lifts = offsets.length === 4 ? [-0.85, -0.08, -0.08, -0.85]
      : [-2.4, -0.45, -0.08, -0.08, -0.45, -2.4];
    // #27 narrow cliff stretches: the road ribbon shrinks to the
    // physics half-width, the shoulder becomes a short lip, and the
    // terrain inner edge drops into a cliff face instead of grass.
    const narrowOf = (i) => race.SEGMENTS[Math.min(i, race.SEGMENTS.length - 1)];
    const roadTransform = (i, offset, lift) =>
      [offset * narrowOf(i).roadHalfWidth, lift];
    const shoulderTransform = (i, offset, lift) => {
      const seg = narrowOf(i);
      return [Math.sign(offset) * (seg.roadHalfWidth + Math.abs(offset) - 1), lift];
    };
    const terrainTransform = (i, offset, lift) => {
      const seg = narrowOf(i);
      if (!seg.narrowAmount) return [offset, lift];
      const inner = Math.abs(offset) <= 1.3;
      const off = inner
        ? Math.sign(offset) * (seg.roadHalfWidth + 0.3)
        : offset;
      const drop = inner ? -5.2 : -6.2;
      return [off, lift + (drop - lift) * seg.narrowAmount];
    };
    for (let start = zone.start; start < zone.end; start += chunkRows) {
      const end = Math.min(zone.end, start + chunkRows);
      const terrain = new THREE.Mesh(
        ribbonGeometry(world, race, offsets, lifts, 0.16, start, end, terrainTransform),
        terrainMaterial,
      );
      terrain.receiveShadow = true;
      terrain.name = `terrain-${zone.id}`;
      terrain.userData.segmentRange = [start, end];
      const shoulder = new THREE.Mesh(
        ribbonGeometry(world, race, [-1.3, -1.14, 1.14, 1.3], [-0.015, 0.012, 0.012, -0.015], 0.5, start, end, shoulderTransform),
        shoulderMaterial,
      );
      shoulder.receiveShadow = true;
      shoulder.userData.segmentRange = [start, end];
      const road = new THREE.Mesh(
        ribbonGeometry(world, race, [-1.14, -1, 1, 1.14], [0.015, 0.03, 0.03, 0.015], 0.5, start, end, roadTransform),
        roadMaterial,
      );
      road.receiveShadow = true;
      road.userData.segmentRange = [start, end];
      // Rock face between the shoulder lip and the dropped terrain,
      // so a narrow stretch reads as a cliff, not a floating road.
      // Away from narrow stretches it collapses flat under the shoulder.
      const cliffTransform = (i, offset, lift) => {
        const seg = narrowOf(i);
        const lip = Math.abs(offset) > 0.995;
        return [Math.sign(offset) * (seg.roadHalfWidth + (lip ? 0.3 : 0.36)),
          lip ? -0.02 : -5.2 * seg.narrowAmount - 0.02];
      };
      const cliff = new THREE.Mesh(
        ribbonGeometry(world, race, [-1, -0.99, 0.99, 1], [0, 0, 0, 0], 0.5, start, end, cliffTransform),
        cliffMaterial,
      );
      cliff.name = "narrow-cliff-face";
      cliff.userData.segmentRange = [start, end];
      group.add(terrain, shoulder, road, cliff);
    }
  }

  // Coast water sits below the bridge deck on both sides.  It is scenery
  // only: the shortcut bridge and road physics remain exactly as in #20.
  const coast = (race.SCENERY_ZONES || track3d.SCENERY_ZONES)
    .find((zone) => zone.id === "coast");
  let waterMaterial = null;
  if (coast) {
  const waterTexture = canvasTexture(384, 384, (ctx, w, h) => {
    const grad = ctx.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, "#7fd4e8");
    grad.addColorStop(0.18, "#35a8cf");
    grad.addColorStop(0.5, "#1f8fc4");
    grad.addColorStop(0.82, "#35a8cf");
    grad.addColorStop(1, "#7fd4e8");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    const rand = seededRand(31415);
    ctx.strokeStyle = "rgba(255,255,255,.5)";
    ctx.lineWidth = 3;
    for (let i = 0; i < 90; i++) {
      const x = rand() * w, y = rand() * h, len = 14 + rand() * 34;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + len / 2, y - 5, x + len, y);
      ctx.stroke();
    }
    speckle(ctx, w, h, rand, ["rgba(255,255,255,.75)"], 160, 2.2);
    // Foam fringes at both shorelines (u edges of the ribbon).
    for (const edgeX of [0, w]) {
      for (let y = 0; y < h; y += 16) {
        ctx.fillStyle = "rgba(255,252,240,.85)";
        ctx.beginPath();
        ctx.arc(edgeX + (edgeX === 0 ? 6 : -6) + Math.sin(y * 0.4) * 5, y, 9, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }, 1, 0.55);
  waterMaterial = new THREE.MeshPhysicalMaterial({
    map: waterTexture, roughness: 0.16, metalness: 0,
    clearcoat: 0.75, clearcoatRoughness: 0.22,
    transparent: true, opacity: 0.92,
  });
  for (const offsets of [[-7.5, -2.3], [2.3, 7.5]]) {
    for (let start = coast.start; start < coast.end; start += chunkRows) {
      const end = Math.min(coast.end, start + chunkRows);
      const water = new THREE.Mesh(
        ribbonGeometry(world, race, offsets, [-2.65, -2.65], 0.08, start, end),
        waterMaterial,
      );
      water.name = "coast-water";
      water.userData.segmentRange = [start, end];
      group.add(water);
    }
  }
  // Bridge piers under the coast road reinforce the elevated crossing.
  const piers = [];
  for (let segment = coast.start + 8; segment < coast.end; segment += 16) {
    for (const offset of [-1.18, 1.18]) piers.push({ segment, offset, scale: 1, variant: 0, zone: "coast" });
  }
  chunkedInstanced(group, piers, new THREE.CylinderGeometry(1.05, 1.45, 7.5, 12),
    new THREE.MeshStandardMaterial({ color: 0xf2e4c9, roughness: 0.8 }), (mesh, i, item) => {
      const point = world.pointAt(item.segment * race.SEGMENT_LENGTH, item.offset, -3.4);
      setInstance(mesh, i, point, 1, item.segment);
    }, { name: "bridge-pier" });
  chunkedInstanced(group, piers, new THREE.CylinderGeometry(1.32, 1.32, 1.0, 12),
    new THREE.MeshStandardMaterial({ color: 0xe4573d, roughness: 0.55 }), (mesh, i, item) => {
      const point = world.pointAt(item.segment * race.SEGMENT_LENGTH, item.offset, -1.15);
      setInstance(mesh, i, point, 1, item.segment);
    }, { name: "bridge-pier-band" });
  chunkedInstanced(group, piers, new THREE.CylinderGeometry(1.7, 1.7, 0.7, 12),
    new THREE.MeshStandardMaterial({ color: 0xfff3da, roughness: 0.75 }), (mesh, i, item) => {
      const point = world.pointAt(item.segment * race.SEGMENT_LENGTH, item.offset, 0.15);
      setInstance(mesh, i, point, 1, item.segment);
    }, { name: "bridge-pier-band" });
  }

  const boostMaterial = new THREE.MeshBasicMaterial({
    map: boostTexture(), transparent: true, opacity: 0.92, depthWrite: false,
  });
  const boostPads = world.boostPads.map((pad) => {
    const mesh = orientedPlane(
      world,
      (pad.segment + 3.5) * race.SEGMENT_LENGTH,
      pad.lane,
      pad.width * 2 * 21,
      7 * 2,
      0.09,
    );
    mesh.material = boostMaterial;
    mesh.renderOrder = 2;
    mesh.name = "boost-pad";
    group.add(mesh);
    return mesh;
  });

  const shortcut = new THREE.Mesh(
    shortcutGeometry(world, race),
    new THREE.MeshStandardMaterial({ map: plankTexture(), roughness: 0.85, side: THREE.DoubleSide }),
  );
  shortcut.castShadow = true;
  shortcut.receiveShadow = true;
  group.add(shortcut);

  // Bridge posts and rope rails make the raised shortcut readable in 3D.
  const bridgePosts = [];
  world.shortcut.forEach((entry, i) => {
    if (i % 5 === 0) bridgePosts.push(entry);
  });
  const postMesh = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.22, 0.28, 4.6, 7),
    new THREE.MeshStandardMaterial({ color: 0x6d4a26, roughness: 0.9 }),
    Math.max(1, bridgePosts.length * 2),
  );
  bridgePosts.forEach((entry, i) => {
    [-1, 1].forEach((side, j) => {
      const point = world.pointAt(
        entry.segment * race.SEGMENT_LENGTH,
        entry.center + side * (entry.width + 0.04),
        2.2,
      );
      setInstance(postMesh, i * 2 + j, point, 1);
    });
  });
  postMesh.count = bridgePosts.length * 2;
  postMesh.name = "bridge-post";
  group.add(postMesh);
  const capMesh = new THREE.InstancedMesh(
    new THREE.SphereGeometry(0.42, 8, 6),
    new THREE.MeshStandardMaterial({ color: 0xe4573d, roughness: 0.45 }),
    Math.max(1, bridgePosts.length * 2),
  );
  capMesh.name = "bridge-post-cap";
  bridgePosts.forEach((entry, i) => {
    [-1, 1].forEach((side, j) => {
      const point = world.pointAt(
        entry.segment * race.SEGMENT_LENGTH,
        entry.center + side * (entry.width + 0.04),
        4.62,
      );
      setInstance(capMesh, i * 2 + j, point, 1);
    });
  });
  capMesh.count = bridgePosts.length * 2;
  group.add(capMesh);
  const ropeMaterial = new THREE.MeshStandardMaterial({ color: 0xf2dfae, roughness: 0.85 });
  // Tracks without a plank-bridge shortcut (level 2) have no rope
  // to draw: a CatmullRom curve through fewer than two points
  // throws inside TubeGeometry, which used to freeze the game on
  // the level-1 finish card when entering level 2.
  for (const side of world.shortcut.length >= 2 ? [-1, 1] : []) {
    for (const lift of [4.35]) {
      const points = world.shortcut.map((entry, i) => {
        const sag = (i % 5) / 5;
        const point = world.pointAt(
          entry.segment * race.SEGMENT_LENGTH,
          entry.center + side * (entry.width + 0.04),
          lift - Math.sin(sag * Math.PI) * 0.42,
        );
        return new THREE.Vector3(point.x, point.y, point.z);
      });
      const rope = new THREE.Mesh(
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 140, 0.09, 6),
        ropeMaterial,
      );
      rope.name = "bridge-rope";
      group.add(rope);
    }
  }

  const startLine = orientedPlane(world, world.start.segment * race.SEGMENT_LENGTH, 0, 42, 4.6, 0.07);
  startLine.material = new THREE.MeshStandardMaterial({
    map: checkerTexture("#1d9e63"), roughness: 0.6,
  });
  startLine.name = "start-line";
  startLine.receiveShadow = true;
  const finishLine = orientedPlane(world, world.finish.segment * race.SEGMENT_LENGTH, 0, 42, 4.6, 0.07);
  finishLine.material = new THREE.MeshStandardMaterial({
    map: checkerTexture("#f2a93b"), roughness: 0.6,
  });
  finishLine.name = "finish-line";
  finishLine.receiveShadow = true;
  group.add(startLine, finishLine);
  group.add(buildGantry(world, race, 20, "极速蜗牛", "#15965c"));
  group.add(buildGantry(world, race, world.finish.segment, "终 点", "#6b3fa0"));
  const environment = buildEnvironmentZones(world, race, track3d);
  group.add(environment.group);
  group.add(buildGuardrails(world, race));
  group.add(buildDangerSigns(world, race, track3d));
  group.add(buildScenery(world, race, track3d));
  group.add(buildBackdrop(world));
  return { group, boostMaterial, boostPads, waterMaterial, sceneryPlan: environment.sceneryPlan };
}

/* Linked split gates (#52): same-colour door pair + trigger plates.
 * Built from the validation config but only shown while the race
 * state actually carries linked switches, so the formal track and
 * multiplayer rooms look exactly as before.  Open door: panel raised,
 * green arrow; closed door: panel down across its lane, red cross.
 * Both panels animate together from the rule's anim progress. */
function gateDoorTexture(open, color) {
  return canvasTexture(512, 192, (ctx, w, h) => {
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = "rgba(255,255,255,.9)";
    ctx.lineWidth = 14;
    ctx.strokeRect(10, 10, w - 20, h - 20);
    ctx.fillStyle = open ? "#0d7a43" : "#b42318";
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, 62, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 16;
    ctx.lineCap = "round";
    ctx.beginPath();
    if (open) {           // green up arrow: this side is passable
      ctx.moveTo(w / 2, h / 2 + 38);
      ctx.lineTo(w / 2, h / 2 - 34);
      ctx.moveTo(w / 2 - 28, h / 2 - 8);
      ctx.lineTo(w / 2, h / 2 - 38);
      ctx.lineTo(w / 2 + 28, h / 2 - 8);
    } else {              // red cross: soft guardrail this side
      ctx.moveTo(w / 2 - 30, h / 2 - 30);
      ctx.lineTo(w / 2 + 30, h / 2 + 30);
      ctx.moveTo(w / 2 + 30, h / 2 - 30);
      ctx.lineTo(w / 2 - 30, h / 2 + 30);
    }
    ctx.stroke();
    ctx.fillStyle = "#ffffff";
    ctx.font = "900 54px system-ui, 'PingFang SC', 'Microsoft YaHei', sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(open ? "开" : "关", w / 2 - 150, h / 2);
    ctx.fillText(open ? "开" : "关", w / 2 + 150, h / 2);
  });
}

function buildLinkedGates(world, race, extraConfigs = []) {
  const group = new THREE.Group();
  group.name = "linked-gates";
  group.visible = false;
  const doors = [];
  const configGroups = [];
  // Validation gates (#52) plus any level gates the page passes in
  // (#55-#57), or exactly the facade's gate configs for the
  // level 1-2 tracks (#54); each config gets its own sub-group so
  // sync can show only the groups the current race carries.
  const seen = new Set();
  const configs = [
    ...(race.GATE_CONFIGS
      ? race.GATE_CONFIGS
      : race.LinkedSwitch ? race.LinkedSwitch.VALIDATION_GATES : []),
    ...extraConfigs,
  ].filter((config) => !seen.has(config.id) && seen.add(config.id));
  for (const config of configs) {
    const configGroup = new THREE.Group();
    configGroup.name = `linked-gates-${config.id}`;
    group.add(configGroup);
    configGroups.push({ groupId: config.id, configGroup });
    const color = new THREE.Color(config.color);
    const frameMaterial = new THREE.MeshStandardMaterial({
      color, roughness: 0.55, emissive: color, emissiveIntensity: 0.18,
    });
    const gatePoint = world.pointAt(config.gateSegment * race.SEGMENT_LENGTH, 0);
    const gate = new THREE.Group();
    gate.position.set(gatePoint.x, gatePoint.y, gatePoint.z);
    gate.rotation.y = -gatePoint.heading;
    // Posts at both edges and the centre divide the fork in two.
    for (const x of [-21, 0, 21]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(1.1, 11, 1.1), frameMaterial);
      post.position.set(x, 5.5, 0);
      post.castShadow = true;
      post.name = "linked-gate-post";
      gate.add(post);
    }
    const banner = new THREE.Mesh(
      new THREE.BoxGeometry(43, 2.6, 0.6),
      new THREE.MeshStandardMaterial({
        map: textTexture(`${config.label} · 联动分流门`, config.color),
        roughness: 0.55,
      }),
    );
    banner.position.y = 11.6;
    banner.name = "linked-gate-banner";
    gate.add(banner);
    const openMaterial = new THREE.MeshStandardMaterial({
      map: gateDoorTexture(true, config.color), roughness: 0.6,
      transparent: true, opacity: 0.96,
    });
    const closedMaterial = new THREE.MeshStandardMaterial({
      map: gateDoorTexture(false, config.color), roughness: 0.6,
      transparent: true, opacity: 0.96,
    });
    for (const side of ["left", "right"]) {
      const panel = new THREE.Mesh(new THREE.BoxGeometry(19.6, 6.4, 0.55), closedMaterial);
      panel.position.set(side === "left" ? -10.5 : 10.5, 3.2, 0);
      panel.castShadow = true;
      panel.name = `linked-gate-door-${side}`;
      gate.add(panel);
      doors.push({ groupId: config.id, side, panel, openMaterial, closedMaterial });
    }
    configGroup.add(gate);
    // Lane tint over the gate zone: green on the open half, red on
    // the closed half, swapped with the doors so the route reads
    // from the fork approach.
    const zoneMid = (config.gateSegment + config.zoneSegments / 2) * race.SEGMENT_LENGTH;
    const tints = {};
    for (const side of ["left", "right"]) {
      const tint = orientedPlane(world, zoneMid,
        side === "left" ? -0.5 : 0.5, 20.6, config.zoneSegments * 2, 0.06);
      tint.material = new THREE.MeshBasicMaterial({
        color: 0x2fa36b, transparent: true, opacity: 0.16, depthWrite: false,
      });
      tint.renderOrder = 1;
      tint.name = `linked-gate-tint-${side}`;
      configGroup.add(tint);
      tints[side] = tint;
    }
    doors.push({ groupId: config.id, tints });
    // Trigger plates: full-width same-colour strips with a sign, so
    // plate, doors and banner read as one linked set.
    for (const segment of config.plateSegments) {
      const plate = orientedPlane(world, (segment + 0.5) * race.SEGMENT_LENGTH,
        0, 40, 2, 0.1);
      plate.material = new THREE.MeshStandardMaterial({
        color, roughness: 0.5, emissive: color, emissiveIntensity: 0.35,
        transparent: true, opacity: 0.92,
      });
      plate.name = "linked-gate-plate";
      configGroup.add(plate);
      doors.push({ groupId: config.id, plate });
      const signPoint = world.pointAt(segment * race.SEGMENT_LENGTH, -1.45);
      const sign = new THREE.Group();
      sign.position.set(signPoint.x, signPoint.y, signPoint.z);
      sign.rotation.y = -signPoint.heading;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 4.4, 8),
        new THREE.MeshStandardMaterial({ color: 0x6d4a26, roughness: 0.9 }));
      post.position.y = 2.2;
      const board = new THREE.Mesh(new THREE.BoxGeometry(7.6, 1.9, 0.24),
        new THREE.MeshStandardMaterial({
          map: textTexture(`${config.label}触发板`, config.color), roughness: 0.6,
        }));
      board.position.y = 4.6;
      board.name = "linked-gate-sign";
      sign.add(post, board);
      configGroup.add(sign);
    }
  }
  function sync(state, clock) {
    const switches = state && state.linkedSwitches;
    group.visible = Boolean(switches);
    if (!switches) return;
    for (const item of configGroups) {
      item.configGroup.visible = switches.groups.some(
        (gateGroup) => gateGroup.id === item.groupId);
    }
    for (const item of doors) {
      const gateGroup = switches.groups.find((g) => g.id === item.groupId);
      if (!gateGroup) continue;
      if (item.panel) {
        const open = gateGroup.openSide === item.side;
        // anim 0..1 swings both panels together after a flip: the
        // newly open panel rises, the newly closed one drops.
        const t = gateGroup.anim;
        const eased = t * t * (3 - 2 * t);
        const raised = open ? eased : 1 - eased;
        item.panel.position.y = 3.2 + raised * 5.6;
        item.panel.material = open ? item.openMaterial : item.closedMaterial;
      } else if (item.tints) {
        for (const side of ["left", "right"]) {
          const open = gateGroup.openSide === side;
          item.tints[side].material.color.set(open ? 0x2fa36b : 0xd64541);
          item.tints[side].material.opacity = open ? 0.13 : 0.2;
        }
      } else if (item.plate) {
        const flash = gateGroup.plateFlashSeconds > 0;
        item.plate.material.emissiveIntensity = flash
          ? 1.1 : 0.35 + Math.sin(clock * 5) * 0.12;
        item.plate.material.opacity = flash ? 1 : 0.92;
      }
    }
  }
  return { group, sync };
}

/* Periodic lifting bridges (#53): deck + slow sand strip + signal.
 * Built from the validation config plus any level bridges the page
 * passes in (#56 level 4), but only shown while the race state
 * actually carries periodic bridges, so the formal track and
 * multiplayer rooms look exactly as before.  Flush deck (high /
 * warning) is the fast line; dropped deck (low) reveals the sand
 * strip under it; rising deck climbs back through the strip.  The
 * bridge-head signal matches the phase: green passable, yellow
 * flashing warning, red low, yellow rising.  Snails on the deck
 * ride it (see syncSnails lift). */
function buildPeriodicBridges(world, race, extraConfigs = []) {
  const group = new THREE.Group();
  group.name = "periodic-bridges";
  group.visible = false;
  const items = [];
  // Validation bridges (#53) plus any level bridges the page
  // passes in (#56/#57), or exactly the facade's bridge configs
  // for the level 1-2 tracks (#54: none); each config gets its
  // own sub-group so sync shows only the bridges carried.
  const seen = new Set();
  const configs = [
    ...(race.BRIDGE_CONFIGS
      ? race.BRIDGE_CONFIGS
      : race.PeriodicBridge ? race.PeriodicBridge.VALIDATION_BRIDGES : []),
    ...extraConfigs,
  ].filter((config) => !seen.has(config.id) && seen.add(config.id));
  for (const config of configs) {
    // Each bridge gets its own sub-group so sync can show only the
    // bridges the current race actually carries.
    const configGroup = new THREE.Group();
    configGroup.name = `periodic-bridges-${config.id}`;
    group.add(configGroup);
    const color = new THREE.Color(config.color);
    const deck = new THREE.Group();
    deck.name = "periodic-bridge-deck";
    const deckSideMaterial = new THREE.MeshStandardMaterial({
      color, roughness: 0.5, emissive: color, emissiveIntensity: 0.16,
    });
    // Deck top: bridge colour with white forward chevrons and
    // yellow edge stripes, so the fast line reads as a deck, not
    // a painted patch, and its direction is obvious.
    const deckTopMaterial = new THREE.MeshStandardMaterial({
      map: canvasTexture(512, 128, (ctx, w, h) => {
        ctx.fillStyle = config.color;
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = "#f2c230";
        ctx.fillRect(0, 0, 22, h);
        ctx.fillRect(w - 22, 0, 22, h);
        ctx.strokeStyle = "rgba(255,255,255,.92)";
        ctx.lineWidth = 17;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(w / 2 - 105, h - 24);
        ctx.lineTo(w / 2, 26);
        ctx.lineTo(w / 2 + 105, h - 24);
        ctx.stroke();
      }),
      roughness: 0.5, emissive: color, emissiveIntensity: 0.1,
    });
    const deckMaterials = [deckSideMaterial, deckSideMaterial,
      deckTopMaterial, deckSideMaterial, deckSideMaterial, deckSideMaterial];
    const railMaterial = new THREE.MeshStandardMaterial({
      color: 0xf2c230, roughness: 0.55,
      emissive: new THREE.Color(0xf2c230), emissiveIntensity: 0.12,
    });
    const sandMaterial = new THREE.MeshStandardMaterial({
      color: 0xd9a960, roughness: 1, transparent: true, opacity: 0,
      depthWrite: false,
    });
    for (let i = 0; i < config.zoneSegments; i++) {
      const segment = config.bridgeSegment + i;
      const mid = (segment + 0.5) * race.SEGMENT_LENGTH;
      const point = world.pointAt(mid, 0, 0.28);
      const seg = race.SEGMENTS[segment];
      const pitch = Math.atan2(seg.y2 - seg.y1, 400);
      const slab = new THREE.Mesh(
        new THREE.BoxGeometry(41, 0.5, 2.08), deckMaterials);
      slab.position.set(point.x, point.y, point.z);
      slab.rotation.order = "YXZ";
      slab.rotation.y = -point.heading;
      slab.rotation.x = pitch;
      slab.castShadow = true;
      slab.receiveShadow = true;
      slab.name = "periodic-bridge-slab";
      deck.add(slab);
      for (const side of [-1, 1]) {
        const railPoint = world.pointAt(mid, side * 0.97, 0.95);
        const rail = new THREE.Mesh(
          new THREE.BoxGeometry(0.55, 0.9, 2.08), railMaterial);
        rail.position.set(railPoint.x, railPoint.y, railPoint.z);
        rail.rotation.order = "YXZ";
        rail.rotation.y = -railPoint.heading;
        rail.rotation.x = pitch;
        rail.name = "periodic-bridge-rail";
        deck.add(rail);
      }
      const sand = orientedPlane(world, mid, 0, 40.5, 2.04, 0.07);
      sand.material = sandMaterial;
      sand.renderOrder = 1;
      sand.name = "periodic-bridge-sand";
      configGroup.add(sand);
    }
    configGroup.add(deck);
    // Static supports + head gantry with the bridge name, so the
    // structure reads even while the deck is dropped out of sight.
    const headPoint = world.pointAt(
      (config.bridgeSegment - 2) * race.SEGMENT_LENGTH, 0);
    const gantry = new THREE.Group();
    gantry.position.set(headPoint.x, headPoint.y, headPoint.z);
    gantry.rotation.y = -headPoint.heading;
    const postMaterial = new THREE.MeshStandardMaterial({
      color: 0x4b5563, roughness: 0.6,
    });
    for (const side of [-1, 1]) {
      const post = new THREE.Mesh(
        new THREE.CylinderGeometry(0.5, 0.6, 11, 10), postMaterial);
      post.position.set(side * 23, 5.5, 0);
      post.castShadow = true;
      post.name = "periodic-bridge-post";
      gantry.add(post);
    }
    const banner = new THREE.Mesh(
      new THREE.BoxGeometry(47, 2.8, 0.6),
      new THREE.MeshStandardMaterial({
        map: textTexture(`${config.label} · 周期升降`, config.color),
        roughness: 0.55,
      }),
    );
    banner.position.y = 10.6;
    banner.name = "periodic-bridge-banner";
    gantry.add(banner);
    configGroup.add(gantry);
    // Advance road sign, before the head, like the danger signs.
    const signPoint = world.pointAt(
      (config.bridgeSegment - 10) * race.SEGMENT_LENGTH, -1.45);
    const sign = new THREE.Group();
    sign.position.set(signPoint.x, signPoint.y, signPoint.z);
    sign.rotation.y = -signPoint.heading;
    const signPost = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.2, 4.4, 8),
      new THREE.MeshStandardMaterial({ color: 0x6d4a26, roughness: 0.9 }));
    signPost.position.y = 2.2;
    const board = new THREE.Mesh(new THREE.BoxGeometry(7.6, 1.9, 0.24),
      new THREE.MeshStandardMaterial({
        map: textTexture("升降桥", "#b7791f"), roughness: 0.6,
      }));
    board.position.y = 4.6;
    board.name = "periodic-bridge-sign";
    sign.add(signPost, board);
    configGroup.add(sign);
    // Signal lights on both sides of the bridge head: red / yellow /
    // green stacked, lit to match the phase (yellow flashes in the
    // warning phase).  Readable from the approach, before braking
    // or committing to the slow strip.
    const lamps = [];
    for (const side of [-1, 1]) {
      const lampPoint = world.pointAt(
        (config.bridgeSegment - 3) * race.SEGMENT_LENGTH, side * 1.18);
      const signalGroup = new THREE.Group();
      signalGroup.position.set(lampPoint.x, lampPoint.y, lampPoint.z);
      signalGroup.rotation.y = -lampPoint.heading;
      const pole = new THREE.Mesh(
        new THREE.CylinderGeometry(0.22, 0.28, 7.6, 8), postMaterial);
      pole.position.y = 3.8;
      pole.castShadow = true;
      const housing = new THREE.Mesh(new THREE.BoxGeometry(1.7, 4.6, 0.8),
        new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.6 }));
      housing.position.y = 8.2;
      housing.name = "periodic-bridge-signal";
      signalGroup.add(pole, housing);
      const lampDefs = [
        ["red", 0xe6392f, 9.65], ["yellow", 0xffd166, 8.2],
        ["green", 0x2fa36b, 6.75],
      ];
      for (const [name, lampColor, y] of lampDefs) {
        const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.62, 14, 10),
          new THREE.MeshStandardMaterial({
            color: lampColor, roughness: 0.35,
            emissive: new THREE.Color(lampColor), emissiveIntensity: 0.08,
          }));
        lamp.position.set(0, y, 0.55);
        lamp.name = `periodic-bridge-lamp-${name}`;
        signalGroup.add(lamp);
        lamps.push({ name, lamp, baseColor: new THREE.Color(lampColor) });
      }
      configGroup.add(signalGroup);
    }
    items.push({ bridgeId: config.id, configGroup, deck, sandMaterial, lamps });
  }
  function sync(state, clock) {
    const bridges = state && state.periodicBridges;
    group.visible = Boolean(bridges);
    if (!bridges) return;
    for (const item of items) {
      const bridge = bridges.bridges.find((b) => b.id === item.bridgeId);
      item.configGroup.visible = Boolean(bridge);
      if (!bridge) continue;
      // Warning tremble: the deck visibly shudders before it drops,
      // on top of the flashing yellow signal and the HUD notice.
      const shake = bridge.phase === "warning"
        ? Math.sin(clock * 42) * 0.055 : 0;
      item.deck.position.y = -(1 - bridge.height01) * bridge.drop + shake;
      item.deck.position.x = bridge.phase === "warning"
        ? Math.sin(clock * 37) * 0.03 : 0;
      item.sandMaterial.opacity = Math.pow(1 - bridge.height01, 1.5) * 0.96;
      const signal = race.PeriodicBridge.PHASE_SIGNALS[bridge.phase];
      for (const { name, lamp, baseColor } of item.lamps) {
        const lit = name === signal
          && (bridge.phase !== "warning" || Math.sin(clock * 10) > -0.2);
        lamp.material.emissiveIntensity = lit ? 1.6 : 0.03;
        lamp.material.color.copy(baseColor).multiplyScalar(lit ? 1 : 0.32);
        lamp.scale.setScalar(lit ? 1.18 : 1);
      }
    }
  }
  return { group, sync };
}
// #43 character materials: PBR physical surfaces -- clearcoat candy
// shells, sheen-soft skin (subsurface approximation), glossy eyes.
// The environment reflection texture is built once in createRenderer
// and applied to character materials only, so buildings/menus keep
// their existing look until their own beautification issues.
let characterEnvTexture = null;

function material(color, roughness = 0.62) {
  return new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.02 });
}

function characterMaterial(color, options = {}) {
  const mat = new THREE.MeshPhysicalMaterial({
    color,
    roughness: 0.5,
    metalness: 0,
    clearcoat: 0.35,
    clearcoatRoughness: 0.35,
    sheen: 0.35,
    sheenRoughness: 0.6,
    sheenColor: new THREE.Color(0xffe8c8),
    envMapIntensity: 0.62,
    ...options,
  });
  if (characterEnvTexture) mat.envMap = characterEnvTexture;
  return mat;
}

// P01-P07 (#43): one look per racer -- body tint, accent, shell
// pattern and head accessory differ so every snail reads at a glance
// from the follow camera (shell pattern + accessory silhouette) and
// from the front (iris colour, blush, goggle frame).
const CHARACTER_LOOKS = {
  player: { body: 0xffd166, belly: 0xfff0c2, accent: 0x1f7fc4, iris: 0x5a3a1e, pattern: "stars", accessory: "scarf" },
  "小蓝": { body: 0xffe3b3, belly: 0xfff6e0, accent: 0x38a8dd, iris: 0x1d5e9e, pattern: "waves", accessory: "droplet" },
  "阿紫": { body: 0xffe0ec, belly: 0xfff2f7, accent: 0xb678e8, iris: 0x6b2d9e, pattern: "moons", accessory: "bow" },
  "橙子": { body: 0xffdfae, belly: 0xfff3d9, accent: 0x7ac74f, iris: 0x8a4b12, pattern: "dots", accessory: "sprout" },
  "青青": { body: 0xe2f2c8, belly: 0xf4fbdf, accent: 0xffd166, iris: 0x1e7a4c, pattern: "clover", accessory: "leaf" },
  "粉粉": { body: 0xffe6ee, belly: 0xfff5f8, accent: 0xff6fa5, iris: 0xa62b5e, pattern: "hearts", accessory: "heart-bow" },
  remote: { body: 0xffe9c4, belly: 0xfff7e3, accent: 0xffd166, iris: 0x3a2a18, pattern: "dots", accessory: "party-cap" },
};

function starGeometry(radius) {
  const shape = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? radius * 0.48 : radius;
    const a = i / 10 * Math.PI * 2 - Math.PI / 2;
    const x = Math.cos(a) * r, y = Math.sin(a) * r;
    if (i === 0) shape.moveTo(x, y); else shape.lineTo(x, y);
  }
  shape.closePath();
  return new THREE.ShapeGeometry(shape);
}

function heartGeometry(radius) {
  const shape = new THREE.Shape();
  shape.moveTo(0, -radius * 0.85);
  shape.bezierCurveTo(-radius * 1.25, radius * 0.05, -radius * 0.72, radius * 1.05, 0, radius * 0.42);
  shape.bezierCurveTo(radius * 0.72, radius * 1.05, radius * 1.25, radius * 0.05, 0, -radius * 0.85);
  return new THREE.ShapeGeometry(shape, 12);
}

function createSnailModel(descriptor) {
  const group = new THREE.Group();
  const inner = new THREE.Group();
  group.add(inner);
  const look = descriptor.kind === "player" ? CHARACTER_LOOKS.player
    : CHARACTER_LOOKS[descriptor.name] || CHARACTER_LOOKS.remote;
  // Skin: warm sheen + a whisper of emissive fakes subsurface glow.
  const body = characterMaterial(new THREE.Color(look.body).offsetHSL(0, 0.12, -0.04), {
    roughness: 0.46, clearcoat: 0.55, clearcoatRoughness: 0.3,
    sheen: 0.7, emissive: new THREE.Color(look.body), emissiveIntensity: 0.06,
  });
  const belly = characterMaterial(look.belly, { roughness: 0.52, clearcoat: 0.4 });
  const accent = characterMaterial(look.accent, {
    roughness: 0.3, clearcoat: 0.9, clearcoatRoughness: 0.18,
  });
  const cream = characterMaterial(0xfff6e0, {
    roughness: 0.28, clearcoat: 0.95, clearcoatRoughness: 0.15,
  });
  // Shell: candy clearcoat over the racer colour, darker glossy spiral.
  const shellColor = new THREE.Color(descriptor.color).offsetHSL(0, 0.1, -0.035);
  const shellMaterial = characterMaterial(shellColor, {
    roughness: 0.26, clearcoat: 0.9, clearcoatRoughness: 0.14,
    sheen: 0.25, iridescence: 0.15, iridescenceIOR: 1.3, envMapIntensity: 0.55,
  });
  const shellDark = characterMaterial(descriptor.shell, {
    roughness: 0.3, clearcoat: 0.9, clearcoatRoughness: 0.2,
  });
  const add = (mesh, name) => { mesh.name = name; inner.add(mesh); return mesh; };

  // P10 foot & torso: chubby scalloped foot skirt, round belly.
  const foot = add(new THREE.Mesh(new THREE.SphereGeometry(1, 28, 18), body), "snail-foot");
  foot.scale.set(2.8, 0.62, 3.95);
  foot.position.y = 0.5;
  for (let i = 0; i < 7; i++) {
    const toe = add(new THREE.Mesh(new THREE.SphereGeometry(0.52, 16, 12), belly), "snail-toe");
    const a = (i / 6 - 0.5) * 1.9;
    toe.scale.set(1, 0.62, 1);
    toe.position.set(Math.sin(a) * 2.45, 0.34, -Math.cos(a) * 3.55);
  }
  const torso = add(new THREE.Mesh(new THREE.CapsuleGeometry(1.45, 3.2, 8, 20), body), "snail-torso");
  torso.rotation.x = Math.PI / 2;
  torso.scale.set(1.32, 1, 0.78);
  torso.position.set(0, 1.22, -0.3);
  const bellyPatch = add(new THREE.Mesh(new THREE.SphereGeometry(1.3, 24, 16), belly), "snail-belly");
  bellyPatch.scale.set(1.25, 0.62, 1.9);
  bellyPatch.position.set(0, 0.86, -0.55);

  // P11 shell: big round candy shell, cream rim, raised spiral tube
  // and this racer's pattern sprinkled around the rear face.
  const shellCenter = new THREE.Vector3(0, 3.05, 0.95);
  const shell = add(new THREE.Mesh(new THREE.SphereGeometry(2.72, 44, 32), shellMaterial), "snail-shell");
  shell.scale.set(1, 1, 0.78);
  shell.position.copy(shellCenter);
  const shellZ = (x, y) => shellCenter.z + 2.72 * 0.78
    * Math.sqrt(Math.max(0.04, 1 - (x / 2.72) ** 2 - ((y - shellCenter.y) / 2.72) ** 2));
  const rim = add(new THREE.Mesh(new THREE.TorusGeometry(2.66, 0.24, 14, 48), cream), "shell-rim");
  rim.scale.set(1, 1, 0.78);
  rim.position.copy(shellCenter);
  rim.rotation.x = 0.1;
  const spiralPoints = [];
  for (let i = 0; i <= 90; i++) {
    const t = i / 90;
    const angle = 0.6 + t * Math.PI * 4.4;
    const radius = 0.16 + t * 1.62;
    const x = 0.3 + Math.cos(angle) * radius;
    const y = 3.2 + Math.sin(angle) * radius;
    spiralPoints.push(new THREE.Vector3(x, y, shellZ(x, y) + 0.04));
  }
  const spiral = add(new THREE.Mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(spiralPoints), 110, 0.155, 10),
    cream,
  ), "shell-spiral");
  const spiralCore = add(new THREE.Mesh(new THREE.SphereGeometry(0.34, 20, 14), accent), "shell-gem");
  spiralCore.scale.set(1, 1, 0.62);
  spiralCore.position.set(0.3, 3.2, shellZ(0.3, 3.2) + 0.16);
  const patternSpots = [[-1.85, 4.35], [1.95, 4.15], [-2.05, 2.55], [2.1, 2.2], [-1.15, 1.15], [1.35, 1.05], [0.1, 5.25]];
  patternSpots.forEach(([x, y], i) => {
    let motif;
    if (look.pattern === "stars") motif = new THREE.Mesh(starGeometry(0.34), cream);
    else if (look.pattern === "hearts") motif = new THREE.Mesh(heartGeometry(0.34), cream);
    else if (look.pattern === "moons") {
      motif = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.13, 8, 20, Math.PI * 1.35), cream);
      motif.rotation.z = 0.8 + i * 0.4;
    } else if (look.pattern === "waves") {
      motif = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.11, 8, 20, Math.PI), accent);
      motif.rotation.z = i % 2 ? 0.25 : Math.PI - 0.25;
    } else if (look.pattern === "clover") {
      motif = new THREE.Group();
      for (let leaf = 0; leaf < 3; leaf++) {
        const blob = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 9), cream);
        blob.scale.set(1, 1, 0.45);
        blob.position.set(Math.cos(leaf * 2.1) * 0.2, Math.sin(leaf * 2.1) * 0.2, 0);
        motif.add(blob);
      }
    } else {
      motif = new THREE.Mesh(new THREE.SphereGeometry(0.3, 16, 12), cream);
      motif.scale.set(1, 1, 0.42);
    }
    motif.name = "shell-pattern";
    motif.position.set(x, y, shellZ(x, y) + 0.07);
    motif.rotation.z = (motif.rotation.z || 0) + (i % 3 - 1) * 0.18;
    inner.add(motif);
  });

  for (const side of [-1, 1]) {
    const sideMotif = new THREE.Mesh(
      look.pattern === "stars" ? starGeometry(0.42)
        : look.pattern === "hearts" ? heartGeometry(0.42)
        : new THREE.SphereGeometry(0.38, 16, 12), cream);
    if (sideMotif.geometry.type === "SphereGeometry") sideMotif.scale.set(0.42, 1, 1);
    sideMotif.name = "shell-pattern";
    sideMotif.position.set(side * 2.62, 3.7, 0.95);
    sideMotif.rotation.y = side * Math.PI / 2;
    inner.add(sideMotif);
  }

  // P12 player number badge: domed cream disc, gold rim, red ring.
  if (descriptor.kind === "player") {
    const badge = new THREE.Group();
    badge.name = "number-badge";
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.86, 24, 16), cream);
    dome.scale.set(1, 1, 0.34);
    const face = new THREE.Mesh(
      new THREE.CircleGeometry(0.8, 32),
      characterMaterial(0xffffff, {
        roughness: 0.24, clearcoat: 1, clearcoatRoughness: 0.1,
        map: canvasTexture(256, 256, (ctx, w, h) => {
          ctx.fillStyle = "#fff8ea"; ctx.fillRect(0, 0, w, h);
          ctx.strokeStyle = "#e85d3f"; ctx.lineWidth = 17;
          ctx.beginPath(); ctx.arc(w / 2, h / 2, 104, 0, Math.PI * 2); ctx.stroke();
          ctx.fillStyle = "#17251c";
          ctx.font = "900 148px system-ui, sans-serif";
          ctx.textAlign = "center"; ctx.textBaseline = "middle";
          ctx.fillText("7", w / 2, h / 2 + 8);
        }),
      }),
    );
    face.position.z = 0.3;
    const badgeRim = new THREE.Mesh(
      new THREE.TorusGeometry(0.84, 0.09, 10, 36),
      characterMaterial(0xf2c14e, { roughness: 0.22, metalness: 0.55, clearcoat: 0.8 }),
    );
    badgeRim.position.z = 0.22;
    badge.add(dome, face, badgeRim);
    badge.position.set(-1.42, 1.9, shellZ(-1.42, 1.9) + 0.1);
    badge.rotation.set(-0.22, 0.3, 0.08);
    inner.add(badge);
  }

  // P13 neck & head: big round head, muzzle, smile, blush, nostrils.
  const neck = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.86, 1.8, 8, 18), body), "snail-neck");
  neck.position.set(0, 2.35, -2.6);
  neck.rotation.x = -0.52;
  const head = add(new THREE.Mesh(new THREE.SphereGeometry(1.22, 36, 26), body), "snail-head");
  head.scale.set(1.1, 0.94, 1.04);
  head.position.set(0, 3.5, -3.62);
  const muzzle = add(new THREE.Mesh(new THREE.SphereGeometry(0.72, 24, 16), belly), "snail-muzzle");
  muzzle.scale.set(1.12, 0.72, 0.8);
  muzzle.position.set(0, 3.22, -4.55);
  const smile = add(new THREE.Mesh(
    new THREE.TorusGeometry(0.36, 0.06, 8, 24, Math.PI),
    characterMaterial(0x7a3b2e, { roughness: 0.45 }),
  ), "snail-smile");
  smile.position.set(0, 3.34, -5.08);
  smile.rotation.z = Math.PI;
  const blushMaterial = characterMaterial(0xff9eb0, {
    roughness: 0.6, transparent: true, opacity: 0.85,
    emissive: new THREE.Color(0xff8fa5), emissiveIntensity: 0.18,
  });
  for (const side of [-1, 1]) {
    const blush = add(new THREE.Mesh(new THREE.SphereGeometry(0.34, 16, 12), blushMaterial), "snail-blush");
    blush.scale.set(1, 0.68, 0.4);
    blush.position.set(side * 0.92, 3.3, -4.42);
    blush.rotation.y = side * 0.55;
    const nostril = add(new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 8),
      characterMaterial(0x7a3b2e, { roughness: 0.5 })), "snail-nostril");
    nostril.position.set(side * 0.2, 3.48, -5.12);
  }

  // P14 eye stalks: thick tapered stalks, big glossy eyes with iris,
  // pupil and twin highlights; lids blink in syncSnails (P19).
  const stalks = [];
  const eyes = [];
  const eyeWhite = characterMaterial(0xffffff, { roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.06 });
  const irisMaterial = characterMaterial(look.iris, { roughness: 0.16, clearcoat: 1 });
  const pupilMaterial = characterMaterial(0x171310, { roughness: 0.14, clearcoat: 1 });
  const sparkle = new THREE.MeshBasicMaterial({ color: 0xffffff });
  for (const side of [-1, 1]) {
    const stalkGroup = new THREE.Group();
    stalkGroup.name = "eye-stalk";
    stalkGroup.position.set(side * 0.46, 4.28, -3.72);
    const stalk = new THREE.Mesh(new THREE.CapsuleGeometry(0.21, 1.35, 6, 14), body);
    stalk.name = "stalk";
    stalk.position.y = 0.78;
    stalk.rotation.z = -side * 0.2;
    const eyeGroup = new THREE.Group();
    eyeGroup.name = "snail-eye";
    eyeGroup.position.set(side * 0.38, 1.72, -0.1);
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.54, 28, 20), eyeWhite);
    eye.name = "eye";
    eye.scale.set(0.94, 1.08, 0.94);
    const iris = new THREE.Mesh(new THREE.SphereGeometry(0.32, 20, 14), irisMaterial);
    iris.name = "iris";
    iris.scale.set(1, 1.12, 0.55);
    iris.position.z = -0.38;
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.21, 16, 12), pupilMaterial);
    pupil.name = "pupil";
    pupil.scale.set(1, 1.15, 0.55);
    pupil.position.z = -0.52;
    const highlight = new THREE.Mesh(new THREE.SphereGeometry(0.1, 10, 8), sparkle);
    highlight.name = "eye-highlight";
    highlight.position.set(-0.13, 0.2, -0.6);
    const highlight2 = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), sparkle);
    highlight2.name = "eye-highlight";
    highlight2.position.set(0.14, -0.14, -0.62);
    const lid = new THREE.Mesh(
      new THREE.SphereGeometry(0.57, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.42), body);
    lid.name = "eyelid";
    lid.scale.set(0.98, 1.05, 0.98);
    lid.rotation.x = -0.5;
    eyeGroup.add(eye, iris, pupil, highlight, highlight2, lid);
    eyes.push(eyeGroup);
    stalkGroup.add(stalk, eyeGroup);
    stalks.push(stalkGroup);
    inner.add(stalkGroup);
  }

  // P15 goggles: accent frames, real tinted lenses, bridge, strap
  // with cream stripes so the back view still pops.
  const lensMaterial = characterMaterial(0xbfe8ff, {
    roughness: 0.05, clearcoat: 1, transparent: true, opacity: 0.38,
    metalness: 0.1, envMapIntensity: 1.4,
  });
  for (const side of [-1, 1]) {
    const frame = add(new THREE.Mesh(new THREE.TorusGeometry(0.47, 0.14, 12, 28), accent), "goggle-frame");
    frame.position.set(side * 0.52, 4.02, -4.62);
    frame.rotation.x = -0.18;
    const lens = add(new THREE.Mesh(new THREE.CircleGeometry(0.44, 28), lensMaterial), "goggle-lens");
    lens.position.set(side * 0.52, 4.02, -4.66);
    lens.rotation.x = -0.18;
    lens.rotation.y = Math.PI;
  }
  const bridge = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.09, 0.34, 4, 10), accent), "goggle-bridge");
  bridge.rotation.z = Math.PI / 2;
  bridge.position.set(0, 4.08, -4.66);
  const strap = add(new THREE.Mesh(new THREE.TorusGeometry(1.28, 0.17, 12, 36), accent), "goggle-strap");
  strap.scale.set(1.02, 0.9, 1);
  strap.position.set(0, 3.78, -3.62);
  strap.rotation.x = 0.32;
  for (let i = 0; i < 5; i++) {
    const stripeBand = add(new THREE.Mesh(new THREE.TorusGeometry(1.3, 0.185, 8, 6, 0.16), cream), "strap-stripe");
    stripeBand.scale.copy(strap.scale);
    stripeBand.position.copy(strap.position);
    stripeBand.rotation.set(strap.rotation.x, 0, 2.35 + i * 0.42);
  }

  // Head accessory per racer (P02-P07 silhouette), bounces in P19.
  const accessory = new THREE.Group();
  accessory.name = "head-accessory";
  accessory.position.set(0.72, 4.62, -3.55);
  accessory.rotation.z = -0.18;
  if (look.accessory === "droplet") {
    const drop = new THREE.Mesh(new THREE.SphereGeometry(0.42, 22, 16), accent);
    drop.scale.set(0.9, 1.15, 0.9);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.62, 18), accent);
    tip.position.y = 0.62;
    const shine = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), sparkle);
    shine.position.set(-0.16, 0.18, -0.34);
    accessory.add(drop, tip, shine);
  } else if (look.accessory === "bow" || look.accessory === "heart-bow") {
    for (const side of [-1, 1]) {
      const wing = new THREE.Mesh(new THREE.SphereGeometry(0.44, 20, 14), accent);
      wing.scale.set(1.25, 0.72, 0.5);
      wing.position.x = side * 0.46;
      wing.rotation.z = side * 0.35;
      accessory.add(wing);
    }
    const knot = new THREE.Mesh(
      look.accessory === "heart-bow" ? heartGeometry(0.34) : new THREE.SphereGeometry(0.24, 16, 12),
      cream);
    knot.position.z = -0.16;
    accessory.add(knot);
  } else if (look.accessory === "sprout" || look.accessory === "leaf") {
    const stem = new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 0.5, 4, 8),
      characterMaterial(0x3f8f4f, { roughness: 0.5 }));
    stem.position.y = 0.28;
    accessory.add(stem);
    const leafMaterial = characterMaterial(0x55b84f, {
      roughness: 0.38, clearcoat: 0.7, sheen: 0.5,
    });
    const leaves = look.accessory === "leaf" ? 3 : 2;
    for (let i = 0; i < leaves; i++) {
      const leaf = new THREE.Mesh(new THREE.SphereGeometry(0.42, 18, 12), leafMaterial);
      leaf.scale.set(1.25, 0.42, 0.72);
      const a = i / leaves * Math.PI * 2;
      leaf.position.set(Math.cos(a) * 0.34, 0.66 + (i === 0 ? 0.14 : 0), Math.sin(a) * 0.3);
      leaf.rotation.set(Math.sin(a) * 0.5, -a, Math.cos(a) * 0.45);
      accessory.add(leaf);
    }
  } else if (look.accessory === "party-cap") {
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.52, 1.05, 24),
      characterMaterial(descriptor.color, { roughness: 0.32, clearcoat: 0.8 }));
    cap.position.y = 0.42;
    const pompom = new THREE.Mesh(new THREE.SphereGeometry(0.24, 16, 12), cream);
    pompom.position.y = 1.02;
    const brim = new THREE.Mesh(new THREE.TorusGeometry(0.52, 0.1, 10, 28), cream);
    brim.rotation.x = Math.PI / 2;
    brim.position.y = -0.08;
    accessory.add(cap, pompom, brim);
    accessory.position.set(0, 4.78, -3.6);
    accessory.rotation.z = 0.14;
  }
  inner.add(accessory);

  // P16 player scarf: striped wrap, knot and a flowing striped tail
  // beside the shell; syncSnails stretches/waves the tail with speed.
  let scarf = null;
  if (descriptor.kind === "player") {
    const scarfMaterial = characterMaterial(0x1473b8, {
      roughness: 0.58, sheen: 0.45, sheenRoughness: 0.45, clearcoat: 0.15,
    });
    const wrap = add(new THREE.Mesh(new THREE.TorusGeometry(0.98, 0.34, 14, 32), scarfMaterial), "scarf-wrap");
    wrap.position.set(0, 2.82, -2.95);
    wrap.rotation.x = 1.12;
    wrap.scale.set(1, 1, 0.9);
    const knot = add(new THREE.Mesh(new THREE.SphereGeometry(0.42, 18, 14), scarfMaterial), "scarf-knot");
    knot.scale.set(1.15, 0.85, 0.9);
    knot.position.set(1.02, 3.2, -2.35);
    scarf = new THREE.Mesh(new THREE.ConeGeometry(0.58, 3.7, 18), scarfMaterial);
    scarf.name = "scarf";
    scarf.scale.set(1.3, 1, 0.34);
    scarf.position.set(2.2, 5.2, -0.25);
    scarf.rotation.x = Math.PI / 2.12;
    scarf.rotation.z = -0.22;
    for (let i = 0; i < 3; i++) {
      const band = new THREE.Mesh(new THREE.TorusGeometry(0.5 - i * 0.11, 0.09, 8, 20), cream);
      band.name = "scarf-stripe";
      band.rotation.x = Math.PI / 2;
      band.position.y = -0.9 + i * 0.85;
      band.scale.set(1, 0.36, 1);
      scarf.add(band);
    }
    inner.add(scarf);
  }

  // P17 ground shadow: soft radial-gradient blob, warm-tinted.
  const shadowTexture = canvasTexture(256, 256, (ctx, w, h) => {
    const grad = ctx.createRadialGradient(w / 2, h / 2, 8, w / 2, h / 2, w / 2);
    grad.addColorStop(0, "rgba(16,32,22,.5)");
    grad.addColorStop(0.62, "rgba(16,32,22,.3)");
    grad.addColorStop(1, "rgba(16,32,22,0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  });
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(7.6, 10.2),
    new THREE.MeshBasicMaterial({ map: shadowTexture, transparent: true, depthWrite: false }),
  );
  shadow.name = "snail-shadow";
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.04;
  shadow.renderOrder = 1;
  group.add(shadow);

  inner.traverse((object) => {
    if (object.isMesh) {
      object.castShadow = true;
      object.receiveShadow = true;
    }
  });

  let label = null;
  let labelText = "";
  function setLabel(text) {
    if (text === labelText) return;
    labelText = text;
    if (label) {
      group.remove(label);
      label.material.map.dispose();
      label.material.dispose();
      label = null;
    }
    if (!text) return;
    label = new THREE.Sprite(new THREE.SpriteMaterial({
      map: labelTexture(text, descriptor.color), transparent: true, depthTest: false,
    }));
    label.name = "name-label";
    label.scale.set(8.8, 2.4, 1);
    label.position.y = 8.1;
    label.renderOrder = 10;
    group.add(label);
  }

  const blinkPhase = [...String(descriptor.key || descriptor.name || "")]
    .reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % 17 / 17;
  return { group, inner, stalks, eyes, accessory, scarf, setLabel, blinkPhase };
}

export function createRenderer({
  canvas, race, track3d, onContextLost, onContextRestored, qualityMode = "auto",
  gateConfigs = [], bridgeConfigs = [], onQualityPrompt,
}) {
  const world = track3d.createWorld(race);
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: "high-performance",
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x8fd0f2);
  scene.fog = new THREE.Fog(0xe3efda, 260, 1050);
  const camera = new THREE.PerspectiveCamera(62, 1, 0.1, 1800);

  const hemisphere = new THREE.HemisphereLight(0xcfeaff, 0x9a7a52, 1.35);
  scene.add(hemisphere);
  // #43: tiny procedural environment (blue sky, warm sun blob, green
  // ground) so character clearcoat/sheen has something to reflect.
  // Applied to character materials only via characterEnvTexture.
  if (!characterEnvTexture) {
    const envScene = new THREE.Scene();
    const skyBall = new THREE.Mesh(
      new THREE.SphereGeometry(50, 16, 12),
      new THREE.MeshBasicMaterial({ color: 0x9fd4f2, side: THREE.BackSide }),
    );
    const sunBall = new THREE.Mesh(
      new THREE.SphereGeometry(9, 12, 8),
      new THREE.MeshBasicMaterial({ color: 0xfff3cf }),
    );
    sunBall.position.set(24, 30, 14);
    const groundBall = new THREE.Mesh(
      new THREE.SphereGeometry(46, 16, 8, 0, Math.PI * 2, Math.PI * 0.55, Math.PI * 0.45),
      new THREE.MeshBasicMaterial({ color: 0x6fae52, side: THREE.BackSide }),
    );
    envScene.add(skyBall, sunBall, groundBall);
    const pmrem = new THREE.PMREMGenerator(renderer);
    characterEnvTexture = pmrem.fromScene(envScene, 0.04).texture;
    pmrem.dispose();
  }
  // Cool rim light from behind-left: separates characters from the
  // track (warm key sun + cool rim, #41 direction).  No shadows.
  const rimLight = new THREE.DirectionalLight(0xbfe3ff, 0.85);
  scene.add(rimLight, rimLight.target);
  const sun = new THREE.DirectionalLight(0xffe3b3, 2.65);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.left = -70;
  sun.shadow.camera.right = 70;
  sun.shadow.camera.top = 70;
  sun.shadow.camera.bottom = -70;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.35;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 260;
  scene.add(sun, sun.target);

  const track = buildTrackMeshes(world, race, track3d);
  scene.add(track.group);
  const linkedGates = buildLinkedGates(world, race, gateConfigs);
  scene.add(linkedGates.group);
  const periodicBridges = buildPeriodicBridges(world, race, bridgeConfigs);
  scene.add(periodicBridges.group);
  const effects = createEffects(THREE, scene);
  const quality = createQualityController({
    mode: normalizeQualityMode(qualityMode),
    tier: initialTier({
      width: window.innerWidth,
      hardwareConcurrency: navigator.hardwareConcurrency,
      saveData: Boolean(navigator.connection && navigator.connection.saveData),
    }),
  });

  const snails = new Map();
  const cameraPosition = new THREE.Vector3();
  const cameraTarget = new THREE.Vector3();
  let cameraReady = false;
  let lastState = null;
  let lastFrameAt = 0;
  let viewport = { width: 1, height: 1 };
  let appliedTier = null;

  canvas.addEventListener("webglcontextlost", (event) => {
    event.preventDefault();
    lastFrameAt = 0;
    quality.resetTiming();
    if (onContextLost) onContextLost();
  });
  canvas.addEventListener("webglcontextrestored", () => {
    appliedTier = null;
    applyQuality(true);
    resize(viewport.width, viewport.height);
    if (onContextRestored) onContextRestored();
  });
  document.addEventListener("visibilitychange", () => {
    // A background tab pause is not a slow frame; do not downgrade for it.
    lastFrameAt = 0;
    quality.resetTiming();
  });

  function applyQuality(force = false) {
    if (!force && appliedTier === quality.tier) return;
    appliedTier = quality.tier;
    const settings = quality.settings;
    renderer.toneMappingExposure = settings.exposure;
    renderer.shadowMap.enabled = settings.shadows;
    sun.castShadow = settings.shadows;
    if (sun.shadow.mapSize.x !== settings.shadowMapSize) {
      sun.shadow.mapSize.set(settings.shadowMapSize, settings.shadowMapSize);
      if (sun.shadow.map) {
        sun.shadow.map.dispose();
        sun.shadow.map = null;
      }
    }
    const extent = settings.shadowExtent;
    sun.shadow.camera.left = -extent;
    sun.shadow.camera.right = extent;
    sun.shadow.camera.top = extent;
    sun.shadow.camera.bottom = -extent;
    sun.shadow.camera.far = extent * 3.6;
    sun.shadow.camera.updateProjectionMatrix();
    scene.fog.near = settings.fogNear;
    scene.fog.far = settings.fogFar;
    camera.far = settings.cameraFar;
    camera.updateProjectionMatrix();
    effects.setBudget(settings.particleBudget);
    scene.traverse((object) => {
      if (object.material) object.material.needsUpdate = true;
    });
  }

  function setQualityMode(mode) {
    quality.setMode(mode);
    applyQuality();
    resize(viewport.width, viewport.height);
    return quality.tier;
  }

  function resize(width, height) {
    quality.resetTiming();
    lastFrameAt = 0;
    viewport = { width, height };
    applyQuality();
    const cap = quality.settings.pixelRatioCap * (width < 760 ? 0.9 : 1);
    const pixelRatio = Math.min(window.devicePixelRatio || 1, cap);
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, height, false);
    camera.aspect = width / Math.max(1, height);
    camera.fov = camera.aspect < 0.75 ? 70 : camera.aspect < 1.15 ? 65 : 60;
    camera.updateProjectionMatrix();
  }

  function syncSnails(state, clock) {
    const descriptors = track3d.snailDescriptors(state);
    const seen = new Set();
    for (const descriptor of descriptors) {
      seen.add(descriptor.key);
      let model = snails.get(descriptor.key);
      if (!model) {
        model = createSnailModel(descriptor);
        snails.set(descriptor.key, model);
        scene.add(model.group);
      }
      const frame = world.frameAt(descriptor.position);
      const segment = frame.segment;
      const onShortcut = segment.shortcut
        && Math.abs(descriptor.x - segment.shortcut.center) <= segment.shortcut.width;
      // Periodic bridge (#53): a snail on the deck rides it up and
      // down; dropped, it rests on the sand strip.  Off-bridge the
      // lift is null and rendering is exactly as before.
      const bridgeLift = race.PeriodicBridge
        ? race.PeriodicBridge.bridgeLiftAt(
            state.periodicBridges, descriptor.position, descriptor.x)
        : null;
      const point = world.pointAt(descriptor.position, descriptor.x,
        onShortcut ? 0.58 : bridgeLift !== null ? bridgeLift + 0.04 : 0.04);
      const speedPct = clamp(descriptor.speed / race.MAX_SPEED, 0, 1.35);
      const bob = state.phase === "running"
        ? Math.abs(Math.sin(clock * (7 + speedPct * 7) + descriptor.position * 0.001)) * 0.13
        : Math.sin(clock * 2.2) * 0.05;
      model.group.position.set(point.x, point.y + bob, point.z);
      model.group.rotation.y = -point.heading
        - descriptor.steer * (descriptor.drifting ? 0.48 : 0.2);
      model.inner.rotation.z = -descriptor.steer * (descriptor.drifting ? 0.24 : 0.13);
      // #27: the snail pitches with the rollercoaster grade -- nose
      // up the climb, nose down the dive (head is towards -z).
      const gradePitch = Math.atan2(segment.y2 - segment.y1, 400);
      model.inner.rotation.x = gradePitch * 0.85
        + (descriptor.boostSeconds > 0 ? -0.045 : 0);
      model.group.visible = descriptor.connected || descriptor.kind !== "remote";
      // P19 (#43): squash & stretch with the bob, blinking lids,
      // accessory bounce and springier eye-stalk lag.
      const squash = state.phase === "running"
        ? Math.sin(clock * (7 + speedPct * 7) + descriptor.position * 0.001)
        : Math.sin(clock * 2.2) * 0.5;
      model.inner.scale.set(1 + squash * 0.028, 1 - squash * 0.04, 1 + squash * 0.02);
      const blinkCycle = (clock * 0.32 + model.blinkPhase) % 1;
      const lidScale = blinkCycle < 0.035
        ? Math.max(0.1, Math.abs(blinkCycle / 0.035 - 0.5) * 2) : 1;
      model.eyes.forEach((eye) => { eye.scale.y = lidScale; });
      if (model.accessory) {
        model.accessory.rotation.x = Math.sin(clock * (6 + speedPct * 6) + model.blinkPhase * 9) * 0.12;
      }
      model.stalks.forEach((stalk, i) => {
        stalk.rotation.z = Math.sin(clock * 5.5 + i * 1.7 + descriptor.position * 0.002) * 0.1
          - descriptor.steer * 0.2;
        stalk.rotation.x = Math.sin(clock * (6 + speedPct * 5) + i * 0.9) * 0.06
          + speedPct * 0.08;
      });
      if (model.scarf) {
        model.scarf.rotation.z = Math.sin(clock * 13) * 0.16;
        model.scarf.scale.y = 0.72 + speedPct * 0.55;
      }
      model.setLabel(descriptor.kind === "remote"
        ? (descriptor.connected ? descriptor.name : `${descriptor.name} · 断线`)
        : "");
    }
    for (const [key, model] of [...snails.entries()]) {
      if (seen.has(key)) continue;
      scene.remove(model.group);
      snails.delete(key);
    }
    return descriptors;
  }

  function updateCamera(state, dt, danger) {
    const back = state.phase === "ready" ? 2100 : camera.aspect < 0.75 ? 2350 : 1850;
    const behind = world.pointAt(
      Math.max(0, state.position - back),
      state.playerX * 0.72,
      state.phase === "ready" ? 10.5 : 8.6,
    );
    const ahead = world.pointAt(state.position + 3200, state.playerX * 0.78, 2.1);
    const desiredPosition = new THREE.Vector3(behind.x, behind.y, behind.z);
    const desiredTarget = new THREE.Vector3(ahead.x, ahead.y, ahead.z);
    if (!cameraReady || dt <= 0) {
      cameraPosition.copy(desiredPosition);
      cameraTarget.copy(desiredTarget);
      cameraReady = true;
    } else {
      const positionK = 1 - Math.exp(-dt * 5.2);
      const targetK = 1 - Math.exp(-dt * 7);
      cameraPosition.lerp(desiredPosition, positionK);
      cameraTarget.lerp(desiredTarget, targetK);
    }
    const fx = effectState({ ...state, maxSpeed: race.MAX_SPEED });
    if (fx.shake > 0) {
      cameraPosition.y += Math.sin(performance.now() * 0.045) * 0.16 * fx.shake;
      cameraPosition.x += Math.sin(performance.now() * 0.037) * 0.07 * fx.shake;
    }
    // Danger tension (#29): a capped tremble and slight FOV widening,
    // already scaled for reduced motion / low quality by danger.js.
    const dangerShake = danger ? Math.min(0.38, danger.shake || 0) : 0;
    if (dangerShake > 0) {
      cameraPosition.y += Math.sin(performance.now() * 0.09) * 0.11 * dangerShake;
      cameraPosition.x += Math.sin(performance.now() * 0.073) * 0.06 * dangerShake;
    }
    camera.position.copy(cameraPosition);
    camera.lookAt(cameraTarget);
    const baseFov = camera.aspect < 0.75 ? 70 : camera.aspect < 1.15 ? 65 : 60;
    const speedFov = baseFov + clamp(state.speed / race.MAX_SPEED, 0, 1.3) * 4
      + fx.fovBoost + (danger ? Math.min(2.6, danger.fov || 0) : 0);
    if (Math.abs(camera.fov - speedFov) > 0.05) {
      camera.fov = lerp(camera.fov, speedFov, dt > 0 ? 1 - Math.exp(-dt * 4) : 1);
      camera.updateProjectionMatrix();
    }
    sun.position.set(cameraPosition.x + 55, cameraPosition.y + 85, cameraPosition.z + 35);
    sun.target.position.copy(cameraTarget);
    rimLight.position.set(cameraPosition.x - 60, cameraPosition.y + 42, cameraPosition.z - 55);
    rimLight.target.position.copy(cameraTarget);
  }

  function adaptQuality() {
    const now = performance.now();
    if (lastFrameAt && !document.hidden) {
      const wasPending = quality.promptPending;
      quality.sample(now - lastFrameAt);
      // #46: slow frames only ask once; they never downgrade alone.
      if (!wasPending && quality.promptPending && onQualityPrompt) onQualityPrompt();
    }
    lastFrameAt = now;
  }

  function cullScenery(state) {
    const playerSegment = Math.floor(state.position / race.SEGMENT_LENGTH);
    track.group.traverse((object) => {
      const range = object.userData && object.userData.segmentRange;
      if (!range) return;
      object.visible = range[1] >= playerSegment - 90 && range[0] <= playerSegment + 280;
    });
  }

  function render(state, clock = 0, dt = 0, danger = null) {
    adaptQuality();
    cullScenery(state);
    lastState = state;
    syncSnails(state, clock);
    updateCamera(state, dt, danger);
    const frame = world.frameAt(state.position);
    const origin = world.pointAt(state.position, state.playerX, 0.1);
    effects.update({
      state: { ...state, maxSpeed: race.MAX_SPEED },
      dt,
      clock,
      origin,
      forward: frame.forward,
      right: frame.right,
      camera,
    });
    track.boostMaterial.opacity = 0.82 + Math.sin(clock * 7) * 0.14;
    linkedGates.sync(state, clock);
    periodicBridges.sync(state, clock);
    if (track.waterMaterial) {
      track.waterMaterial.map.offset.y = -((clock * 0.035) % 1);
    }
    renderer.render(scene, camera);
  }

  function dispose() {
    scene.traverse((object) => {
      if (object.geometry) object.geometry.dispose();
      const materials = Array.isArray(object.material)
        ? object.material : object.material ? [object.material] : [];
      for (const material of materials) {
        if (material.map) material.map.dispose();
        material.dispose();
      }
    });
    renderer.dispose();
  }

  return {
    render,
    resize,
    setQualityMode,
    dispose,
    dismissQualityPrompt: () => quality.dismissPrompt(),
    chooseSmoothQuality: () => {
      const tier = quality.chooseSmooth();
      applyQuality();
      resize(viewport.width, viewport.height);
      return tier;
    },
    world,
    stats: () => {
      let nanGeometries = 0;
      const nanNames = [];
      scene.traverse((object) => {
        const position = object.geometry && object.geometry.attributes.position;
        if (!position) return;
        for (let i = 0; i < position.array.length; i++) {
          if (!Number.isFinite(position.array[i])) {
            nanGeometries++;
            nanNames.push(object.name || object.geometry.type || object.type);
            break;
          }
        }
      });
      let instancedMeshes = 0;
      let instancedInstances = 0;
      scene.traverse((object) => {
        if (object.isInstancedMesh) {
          instancedMeshes++;
          instancedInstances += object.count;
        }
      });
      return {
        drawCalls: renderer.info.render.calls,
        sceneryPlacements: track.sceneryPlan.length,
        sceneryKinds: [...new Set(track.sceneryPlan.map((item) => item.kind))],
        currentZone: lastState ? track3d.zoneAt(Math.floor(lastState.position / race.SEGMENT_LENGTH), race.SCENERY_ZONES).id : null,
        instancedMeshes,
        instancedInstances,
        triangles: renderer.info.render.triangles,
        snails: snails.size,
        nanGeometries,
        qualityTier: quality.tier,
        qualityMode: quality.mode,
        qualityPromptPending: quality.promptPending,
        fps: quality.fps,
        pixelRatio: renderer.getPixelRatio(),
        shadows: renderer.shadowMap.enabled,
        ...effects.stats(),
        nanNames,
        phase: lastState && lastState.phase,
      };
    },
  };
}
