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

function roadTexture() {
  return canvasTexture(512, 256, (ctx, w, h) => {
    ctx.fillStyle = "#454b53";
    ctx.fillRect(0, 0, w, h);
    // Deterministic asphalt speckle; no external image assets.
    let seed = 918273;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let i = 0; i < 5200; i++) {
      const shade = 58 + Math.floor(rand() * 42);
      ctx.fillStyle = `rgb(${shade},${shade + 4},${shade + 9})`;
      ctx.fillRect(rand() * w, rand() * h, 1.6, 1.6);
    }
    const edge = w * 0.061;
    for (const x of [0, w - edge]) {
      ctx.fillStyle = "#c93b32";
      ctx.fillRect(x, 0, edge, h / 2);
      ctx.fillStyle = "#f2ead8";
      ctx.fillRect(x, h / 2, edge, h / 2);
    }
    ctx.fillStyle = "rgba(255,255,255,.08)";
    ctx.fillRect(w * 0.28, 0, w * 0.44, h);
    ctx.fillStyle = "#f7f2df";
    ctx.fillRect(edge + 5, 0, 5, h);
    ctx.fillRect(w - edge - 10, 0, 5, h);
    // Lane dashes occupy half of each texture repeat.
    for (const x of [w * 0.365, w * 0.635]) ctx.fillRect(x - 4, 0, 8, h * 0.52);
  });
}

function grassTexture() {
  return canvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = "#5f9c46";
    ctx.fillRect(0, 0, w, h);
    let seed = 13579;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let i = 0; i < 4200; i++) {
      ctx.strokeStyle = rand() > 0.5 ? "#6fae52" : "#4d8439";
      const x = rand() * w, y = rand() * h;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + rand() * 4 - 2, y - 4 - rand() * 6);
      ctx.stroke();
    }
  }, 18, 18);
}

function plankTexture() {
  return canvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = "#a97438";
    ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 32) {
      ctx.fillStyle = y % 64 ? "#b98545" : "#9a6830";
      ctx.fillRect(0, y, w, 30);
      ctx.fillStyle = "rgba(70,42,16,.65)";
      ctx.fillRect(0, y + 30, w, 2);
      for (let x = 18; x < w; x += 72) {
        ctx.beginPath();
        ctx.arc(x, y + 15, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }, 1, 8);
}

function checkerTexture() {
  return canvasTexture(256, 64, (ctx, w, h) => {
    const cell = w / 12;
    for (let x = 0; x < 12; x++) {
      for (let y = 0; y < 3; y++) {
        ctx.fillStyle = (x + y) % 2 ? "#17191c" : "#f6f3e8";
        ctx.fillRect(x * cell, y * h / 3, cell, h / 3);
      }
    }
  });
}

function boostTexture() {
  const texture = canvasTexture(256, 256, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "rgba(20,190,105,.72)";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "rgba(217,255,233,.95)";
    // The ground plane maps canvas-left to race-forward.
    for (const x of [42, 128, 214]) {
      ctx.beginPath();
      ctx.moveTo(x + 34, h * 0.18);
      ctx.lineTo(x - 34, h * 0.5);
      ctx.lineTo(x + 34, h * 0.82);
      ctx.lineTo(x + 62, h * 0.82);
      ctx.lineTo(x - 4, h * 0.5);
      ctx.lineTo(x + 62, h * 0.18);
      ctx.closePath();
      ctx.fill();
    }
  });
  texture.center.set(0.5, 0.5);
  texture.rotation = 0;
  return texture;
}

function textTexture(text, background, foreground = "#ffffff") {
  return canvasTexture(1024, 128, (ctx, w, h) => {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = foreground;
    ctx.font = "900 64px system-ui, 'PingFang SC', 'Microsoft YaHei', sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, w / 2, h / 2 + 2);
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

function buildGantry(world, race, segment, label, background) {
  const group = new THREE.Group();
  const point = world.pointAt(segment * race.SEGMENT_LENGTH, 0);
  group.position.set(point.x, point.y, point.z);
  group.rotation.y = -point.heading;
  const postMaterial = new THREE.MeshStandardMaterial({ color: 0x374151, roughness: 0.65 });
  for (const side of [-1, 1]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.55, 17, 10), postMaterial);
    post.position.set(side * 25, 8.5, 0);
    post.castShadow = true;
    group.add(post);
  }
  const banner = new THREE.Mesh(
    new THREE.BoxGeometry(52, 4.6, 0.7),
    new THREE.MeshStandardMaterial({ map: textTexture(label, background), roughness: 0.55 }),
  );
  banner.position.y = 16.2;
  banner.castShadow = true;
  group.add(banner);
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

function groundTexture(zone) {
  const palettes = {
    mountain: ["#5f9c46", "#6fae52", "#4d8439"],
    city: ["#7d858d", "#8b939b", "#6e767e"],
    coast: ["#d8c58f", "#e5d3a2", "#c3ab72"],
    desert: ["#d9a960", "#e8bc78", "#c48f45"],
    "tunnel-festival": ["#6d8f57", "#7ca166", "#5b7d49"],
  };
  const [base, light, dark] = palettes[zone.id] || palettes.mountain;
  return canvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);
    let seed = 4409 + zone.start;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    if (zone.id === "city") {
      ctx.strokeStyle = "rgba(45,52,58,.35)";
      ctx.lineWidth = 3;
      for (let i = 0; i <= 4; i++) {
        ctx.beginPath(); ctx.moveTo(i * 64, 0); ctx.lineTo(i * 64, h); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(0, i * 64); ctx.lineTo(w, i * 64); ctx.stroke();
      }
    }
    for (let i = 0; i < 2600; i++) {
      ctx.fillStyle = rand() > 0.5 ? light : dark;
      const size = zone.id === "desert" || zone.id === "coast" ? 2.4 : 1.7;
      ctx.fillRect(rand() * w, rand() * h, size, size);
    }
  }, 16, 16);
}

function buildingTexture() {
  return canvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = "#d8d2c4";
    ctx.fillRect(0, 0, w, h);
    for (let y = 18; y < h - 18; y += 34) {
      for (let x = 16; x < w - 16; x += 36) {
        ctx.fillStyle = (x + y) % 72 ? "#31566e" : "#e9c46a";
        ctx.fillRect(x, y, 22, 20);
        ctx.fillStyle = "rgba(255,255,255,.28)";
        ctx.fillRect(x + 3, y + 3, 7, 14);
      }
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

  // Shared geometries/materials: hundreds of placements, a handful of assets.
  const trunkGeometry = new THREE.CylinderGeometry(0.34, 0.58, 6.4, 7);
  const trunkMaterial = std(0x6b4a2f, 0.92);
  const pineGeometry = new THREE.ConeGeometry(3.1, 9.5, 8);
  const pineMaterial = std(0x256b45, 0.9, { flatShading: true });
  chunkedInstanced(group, byKind("pine"), trunkGeometry, trunkMaterial, (mesh, i, item) => {
    const p = pointFor(item, 3.2 * item.scale);
    setInstance(mesh, i, p, item.scale, item.segment);
  }, { castShadow: true, name: "pine-trunk" });
  for (let layer = 0; layer < 3; layer++) {
    chunkedInstanced(group, byKind("pine"), pineGeometry, pineMaterial, (mesh, i, item) => {
      const p = pointFor(item, (7 + layer * 3.1) * item.scale);
      const width = item.scale * (1.08 - layer * 0.24);
      setInstanceTransform(mesh, i, p, { x: width, y: item.scale * 0.72, z: width }, item.segment + layer);
    }, { castShadow: true, name: "pine-canopy" });
  }

  const canopyGeometry = new THREE.SphereGeometry(2.8, 8, 6);
  const canopyMaterial = std(0x3d8b4f, 0.88, { flatShading: true });
  chunkedInstanced(group, byKind("tree"), trunkGeometry, trunkMaterial, (mesh, i, item) => {
    setInstance(mesh, i, pointFor(item, 3.1 * item.scale), item.scale, item.segment);
  }, { castShadow: true, name: "tree-trunk" });
  for (let blob = 0; blob < 3; blob++) {
    chunkedInstanced(group, byKind("tree"), canopyGeometry, canopyMaterial, (mesh, i, item) => {
      const base = pointFor(item);
      const dx = [-1.5, 0, 1.5][blob] * item.scale;
      const dz = [0.3, -0.2, 0.25][blob] * item.scale;
      setInstance(mesh, i, {
        x: base.x + base.right.x * dx + base.forward.x * dz,
        y: base.y + (6.4 + (blob === 1 ? 1.1 : 0)) * item.scale,
        z: base.z + base.right.z * dx + base.forward.z * dz,
      }, item.scale * (blob === 1 ? 1.08 : 0.82), item.segment + blob);
    }, { castShadow: true, name: "tree-canopy" });
  }

  const buildingGeometry = new THREE.BoxGeometry(1, 1, 1);
  const buildingMaterial = new THREE.MeshStandardMaterial({ map: buildingTexture(), roughness: 0.78 });
  const roofMaterial = std(0x8c4a3c, 0.82, { flatShading: true });
  const buildingColors = [0xf2e3c6, 0xd9e6ee, 0xe8c7b8, 0xcfe0d2, 0xf0d49a, 0xd8d2e8];
  chunkedInstanced(group, byKind("building"), buildingGeometry, buildingMaterial, (mesh, i, item) => {
    const height = 17 + item.scale * 17;
    const width = 11 + (item.variant % 3) * 3.5;
    const p = pointFor(item, height / 2 - 0.4);
    setInstanceTransform(mesh, i, p, { x: width, y: height, z: width * 0.82 }, -p.heading);
    mesh.setColorAt(i, new THREE.Color(buildingColors[item.variant % buildingColors.length]));
  }, { castShadow: true, name: "building" });
  chunkedInstanced(group, byKind("building"), new THREE.ConeGeometry(0.72, 0.32, 4), roofMaterial, (mesh, i, item) => {
    const height = 17 + item.scale * 17;
    const width = 11 + (item.variant % 3) * 3.5;
    const p = pointFor(item, height + width * 0.11);
    setInstanceTransform(mesh, i, p, { x: width, y: width, z: width * 0.82 }, -p.heading + Math.PI / 4);
  }, { castShadow: true, name: "building-roof" });

  const lampPoleGeometry = new THREE.CylinderGeometry(0.16, 0.24, 8.6, 7);
  const lampPoleMaterial = std(0x46515c, 0.62);
  const lampHeadGeometry = new THREE.BoxGeometry(1.5, 0.42, 0.72);
  const lampHeadMaterial = new THREE.MeshStandardMaterial({
    color: 0xfff0b3, emissive: 0xffd66e, emissiveIntensity: 0.55, roughness: 0.4,
  });
  chunkedInstanced(group, byKind("lamp"), lampPoleGeometry, lampPoleMaterial, (mesh, i, item) => {
    setInstance(mesh, i, pointFor(item, 4.3), 1, item.segment);
  }, { castShadow: true, name: "lamp-pole" });
  chunkedInstanced(group, byKind("lamp"), lampHeadGeometry, lampHeadMaterial, (mesh, i, item) => {
    const p = pointFor(item, 8.75, item.offset - Math.sign(item.offset) * 0.035);
    setInstanceTransform(mesh, i, p, { x: 1, y: 1, z: 1 }, -p.heading);
  }, { name: "lamp-head" });

  // Palms lean over the coast road without entering the racing line.
  chunkedInstanced(group, byKind("palm"), trunkGeometry, std(0x8a6a42, 0.92), (mesh, i, item) => {
    const p = pointFor(item, 4.6 * item.scale);
    setInstanceTransform(mesh, i, p, { x: item.scale * 0.72, y: item.scale * 1.55, z: item.scale * 0.72 },
      -p.heading, Math.sign(item.offset) * 0.16);
  }, { castShadow: true, name: "palm-trunk" });
  const frondGeometry = new THREE.ConeGeometry(0.55, 6.8, 5);
  const frondMaterial = std(0x2e9e62, 0.86, { flatShading: true });
  for (let frond = 0; frond < 6; frond++) {
    chunkedInstanced(group, byKind("palm"), frondGeometry, frondMaterial, (mesh, i, item) => {
      const base = pointFor(item, 10.2 * item.scale, item.offset - Math.sign(item.offset) * 0.07);
      const angle = frond / 6 * Math.PI * 2 + item.segment;
      const p = {
        x: base.x + Math.cos(angle) * 2.35 * item.scale,
        y: base.y - 0.75 * item.scale,
        z: base.z + Math.sin(angle) * 2.35 * item.scale,
      };
      setInstanceTransform(mesh, i, p, { x: item.scale, y: item.scale, z: item.scale * 0.42 }, -angle, Math.PI / 2.65);
    }, { castShadow: true, name: "palm-frond" });
  }

  const cactusMaterial = std(0x3f8f5f, 0.82, { flatShading: true });
  chunkedInstanced(group, byKind("cactus"), new THREE.CapsuleGeometry(0.72, 4.8, 4, 8), cactusMaterial, (mesh, i, item) => {
    setInstance(mesh, i, pointFor(item, 3.1 * item.scale), item.scale, item.segment);
  }, { castShadow: true, name: "cactus" });
  for (const sideSign of [-1, 1]) {
    chunkedInstanced(group, byKind("cactus"), new THREE.CapsuleGeometry(0.42, 2.2, 4, 7), cactusMaterial, (mesh, i, item) => {
      const base = pointFor(item);
      setInstance(mesh, i, {
        x: base.x + base.right.x * sideSign * 1.05 * item.scale,
        y: base.y + 3.7 * item.scale,
        z: base.z + base.right.z * sideSign * 1.05 * item.scale,
      }, item.scale, item.segment + sideSign);
    }, { castShadow: true, name: "cactus-arm" });
  }

  chunkedInstanced(group, byKind("dune"), new THREE.SphereGeometry(1, 10, 6), std(0xe0aa5e, 1, { flatShading: true }), (mesh, i, item) => {
    const p = pointFor(item, -1.2);
    setInstanceTransform(mesh, i, p, { x: 34 * item.scale, y: 7.5 * item.scale, z: 20 * item.scale }, -p.heading);
  }, { name: "dune" });
  chunkedInstanced(group, byKind("mountain"), new THREE.ConeGeometry(1, 1, 7), std(0x667b74, 1, { flatShading: true }), (mesh, i, item) => {
    const p = pointFor(item, 18 * item.scale - 3);
    setInstanceTransform(mesh, i, p, { x: 38 * item.scale, y: 40 * item.scale, z: 34 * item.scale }, item.segment * 0.31);
  }, { name: "mountain" });
  chunkedInstanced(group, byKind("mountain"), new THREE.ConeGeometry(1, 1, 7), std(0xf4f7f5, 0.92, { flatShading: true }), (mesh, i, item) => {
    const p = pointFor(item, 32 * item.scale - 3);
    setInstanceTransform(mesh, i, p, { x: 12.5 * item.scale, y: 13 * item.scale, z: 11 * item.scale }, item.segment * 0.31);
  }, { name: "mountain-snow" });
  chunkedInstanced(group, byKind("rock"), new THREE.DodecahedronGeometry(1.6, 0), std(0x8d949c, 0.96, { flatShading: true }), (mesh, i, item) => {
    setInstance(mesh, i, pointFor(item, 0.85 * item.scale), item.scale, item.segment * 0.43);
  }, { castShadow: true, name: "rock" });

  chunkedInstanced(group, byKind("buoy"), new THREE.CylinderGeometry(0.85, 1.15, 2.6, 9), std(0xe4572e, 0.7), (mesh, i, item) => {
    setInstance(mesh, i, pointFor(item, -1.7), item.scale, item.segment);
  }, { name: "buoy" });
  chunkedInstanced(group, byKind("signpost"), lampPoleGeometry, std(0x6d4a26, 0.9), (mesh, i, item) => {
    setInstanceTransform(mesh, i, pointFor(item, 3.4), { x: 0.8, y: 0.8, z: 0.8 }, item.segment);
  }, { castShadow: true, name: "signpost-pole" });
  chunkedInstanced(group, byKind("signpost"), new THREE.BoxGeometry(4.8, 1.55, 0.28),
    new THREE.MeshStandardMaterial({ map: textTexture("蜗牛赛道 ›", "#ffcf4d", "#4a2c04"), roughness: 0.68 }), (mesh, i, item) => {
    const p = pointFor(item, 6.7);
    setInstanceTransform(mesh, i, p, { x: 1, y: 1, z: 1 }, -p.heading);
    mesh.setColorAt(i, new THREE.Color([0xffcf4d, 0x7fd1ae, 0xf6a6c1, 0x9ec5e5][item.variant % 4]));
  }, { castShadow: true, name: "signpost-board" });

  // Spectator stands: stepped original bleachers, roof and instanced crowd.
  const standMaterial = std(0x51606d, 0.8);
  const standRoofMaterial = std(0xc94f42, 0.76, { flatShading: true });
  for (let step = 0; step < 3; step++) {
    chunkedInstanced(group, byKind("spectator-stand"), buildingGeometry, standMaterial, (mesh, i, item) => {
      const p = pointFor(item, 1.2 + step * 1.55, item.offset + Math.sign(item.offset) * step * 0.055);
      setInstanceTransform(mesh, i, p, { x: 3.2, y: 2.4 + step * 0.7, z: 22 }, -p.heading);
    }, { castShadow: true, name: "spectator-stand" });
  }
  chunkedInstanced(group, byKind("spectator-stand"), buildingGeometry, standRoofMaterial, (mesh, i, item) => {
    const p = pointFor(item, 10.6, item.offset + Math.sign(item.offset) * 0.09);
    setInstanceTransform(mesh, i, p, { x: 8.5, y: 0.65, z: 24 }, -p.heading);
  }, { castShadow: true, name: "spectator-roof" });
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

  // Open rock tunnel: high arches and side walls, with slots so the
  // follow camera and road remain readable (no new lighting in #21).
  const tunnelMaterial = std(0x6f6258, 0.98, { flatShading: true });
  chunkedInstanced(group, byKind("tunnel-arch"), new THREE.TorusGeometry(27, 2.35, 8, 24, Math.PI), tunnelMaterial, (mesh, i, item) => {
    const p = pointFor(item, 0.4);
    setInstanceTransform(mesh, i, p, { x: 1, y: 0.82, z: 1 }, -p.heading);
  }, { castShadow: true, name: "tunnel-arch" });
  const tunnelWalls = [];
  for (let segment = 892; segment <= 1004; segment += 4) {
    for (const offset of [-1.48, 1.48]) tunnelWalls.push({ segment, offset, scale: 1, variant: segment % 3, zone: "tunnel-festival" });
  }
  chunkedInstanced(group, tunnelWalls, buildingGeometry, tunnelMaterial, (mesh, i, item) => {
    const p = pointFor(item, 6.2);
    setInstanceTransform(mesh, i, p, { x: 2.6, y: 13.5, z: 8.4 }, -p.heading);
    mesh.setColorAt(i, new THREE.Color([0x77675a, 0x66584e, 0x86766a][item.variant]));
  }, { castShadow: true, name: "tunnel-wall" });

  return { group, sceneryPlan };
}

function buildGuardrails(world, race) {
  const group = new THREE.Group();
  const posts = [];
  const rails = [];
  for (let segment = 4; segment < race.SEGMENTS.length - 4; segment += 4) {
    for (const side of [-1, 1]) {
      const seg = race.SEGMENTS[segment];
      if (side > 0 && seg.shortcut) continue;
      if (segment >= 892 && segment <= 1004) continue; // tunnel walls instead
      // #27: a narrow cliff stretch has no guardrail to save you --
      // only edge posts on the lip, so the drop reads as danger.
      const narrow = seg.narrowAmount > 0.25;
      const offset = side * (narrow ? seg.roadHalfWidth + 0.14 : 1.24);
      const item = { segment, offset, scale: 1, variant: Math.floor(segment / 4) % 2, zone: "" };
      posts.push(item);
      if (!narrow) rails.push(item);
    }
  }
  const pointFor = (item, lift) => world.pointAt(item.segment * race.SEGMENT_LENGTH, item.offset, lift);
  chunkedInstanced(group, posts, new THREE.BoxGeometry(0.42, 1.55, 0.42),
    new THREE.MeshStandardMaterial({ color: 0xd8dde2, roughness: 0.55 }), (mesh, i, item) => {
      const p = pointFor(item, 0.78);
      setInstanceTransform(mesh, i, p, { x: 1, y: 1, z: 1 }, -p.heading);
    }, { name: "guardrail-post" });
  chunkedInstanced(group, rails, new THREE.BoxGeometry(0.22, 0.52, 8.35),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.48 }), (mesh, i, item) => {
      const before = world.pointAt(item.segment * race.SEGMENT_LENGTH, item.offset, 1.22);
      const after = world.pointAt((item.segment + 4) * race.SEGMENT_LENGTH, item.offset, 1.22);
      const p = world.pointAt((item.segment + 2) * race.SEGMENT_LENGTH, item.offset, 1.22);
      const horizontal = Math.hypot(after.x - before.x, after.z - before.z);
      const pitch = Math.atan2(after.y - before.y, horizontal);
      setInstanceTransform(mesh, i, p, { x: 1, y: 1, z: 1 }, -p.heading, 0, pitch);
      mesh.setColorAt(i, new THREE.Color(item.variant ? 0xc93b32 : 0xf2ead8));
    }, { name: "guardrail-rail" });
  return group;
}

function buildDangerSigns(world, race, track3d) {
  const group = new THREE.Group();
  const markers = track3d.createSceneryMarkers(race);
  const poleMaterial = new THREE.MeshStandardMaterial({ color: 0x46515c, roughness: 0.62 });
  const textures = {
    "-1": textTexture("‹‹‹", "#c93b32"),
    "1": textTexture("›››", "#c93b32"),
  };
  const narrowTexture = textTexture("窄路悬崖", "#c93b32");
  for (const sign of markers.narrowSigns || []) {
    const point = world.pointAt(sign.segment * race.SEGMENT_LENGTH, sign.offset);
    const holder = new THREE.Group();
    holder.position.set(point.x, point.y, point.z);
    holder.rotation.y = -point.heading;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 5.6, 7), poleMaterial);
    pole.position.y = 2.8;
    const board = new THREE.Mesh(
      new THREE.BoxGeometry(7.6, 2.25, 0.3),
      new THREE.MeshStandardMaterial({ map: narrowTexture, roughness: 0.58 }),
    );
    board.position.y = 6.15;
    board.castShadow = true;
    board.name = "narrow-sign";
    holder.add(pole, board);
    group.add(holder);
  }
  for (const sign of markers.dangerSigns) {
    const point = world.pointAt(sign.segment * race.SEGMENT_LENGTH, sign.offset);
    const holder = new THREE.Group();
    holder.position.set(point.x, point.y, point.z);
    holder.rotation.y = -point.heading;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 5.6, 7), poleMaterial);
    pole.position.y = 2.8;
    const board = new THREE.Mesh(
      new THREE.BoxGeometry(6.4, 2.25, 0.3),
      new THREE.MeshStandardMaterial({ map: textures[String(sign.direction)], roughness: 0.58 }),
    );
    board.position.y = 6.15;
    board.castShadow = true;
    board.name = "danger-sign";
    holder.add(pole, board);
    group.add(holder);
  }
  return group;
}

function buildScenery(world, race, track3d) {
  const group = new THREE.Group();
  const sprites = [];
  race.SEGMENTS.forEach((segment) => {
    const zone = track3d.zoneAt(segment.index).id;
    segment.sprites.forEach((sprite) => {
      if (sprite.kind === "sign") sprites.push({ segment, sprite });
      else if ((zone === "mountain" || zone === "tunnel-festival")
        && ["bush", "mushroom", "flower", "pot"].includes(sprite.kind)) {
        sprites.push({ segment, sprite });
      }
    });
  });
  const byKind = (kind) => sprites.filter(({ sprite }) => sprite.kind === kind);
  // Chunked instancing lets frustum culling skip most of the track.
  const chunksOf = (items) => {
    const chunks = new Map();
    for (const item of items) {
      const key = Math.floor(item.segment.index / 96);
      if (!chunks.has(key)) chunks.set(key, []);
      chunks.get(key).push(item);
    }
    return [...chunks.values()];
  };

  const trunkGeometry = new THREE.CylinderGeometry(0.32, 0.55, 5.6, 7);
  const trunkMaterial = new THREE.MeshStandardMaterial({ color: 0x6b4a2f, roughness: 0.9 });
  const canopyGeometry = new THREE.SphereGeometry(2.6, 8, 6);
  const canopyMaterial = new THREE.MeshStandardMaterial({ color: 0x2f7d47, roughness: 0.85, flatShading: true });
  for (const trees of chunksOf(byKind("tree"))) {
    const trunk = new THREE.InstancedMesh(trunkGeometry, trunkMaterial, trees.length);
    const canopy = new THREE.InstancedMesh(canopyGeometry, canopyMaterial, trees.length * 3);
    trees.forEach(({ segment, sprite }, i) => {
      const base = world.pointAt(segment.index * race.SEGMENT_LENGTH, sprite.offset);
      const scale = sprite.scale;
      setInstance(trunk, i, { ...base, y: base.y + 2.8 * scale }, scale, segment.index);
      const blobs = [[0, 7.2, 0, 1.15], [-1.7, 5.9, 0.4, 0.82], [1.7, 6.1, -0.3, 0.88]];
      blobs.forEach(([dx, dy, dz, blobScale], j) => {
        setInstance(canopy, i * 3 + j, {
          x: base.x + (base.right.x * dx + base.forward.x * dz) * scale,
          y: base.y + dy * scale,
          z: base.z + (base.right.z * dx + base.forward.z * dz) * scale,
        }, scale * blobScale, segment.index + j);
      });
    });
    trunk.castShadow = canopy.castShadow = true;
    for (const mesh of [trunk, canopy]) {
      mesh.userData.segmentRange = [trees[0].segment.index, trees[trees.length - 1].segment.index];
      if (mesh.computeBoundingSphere) mesh.computeBoundingSphere();
    }
    group.add(trunk, canopy);
  }

  const simpleKinds = [
    ["post", new THREE.BoxGeometry(0.55, 2.4, 0.55), 0xf0e6cf, 1.2],
    ["bush", new THREE.SphereGeometry(1.7, 7, 5), 0x31734a, 1.0],
    ["rock", new THREE.DodecahedronGeometry(1.45, 0), 0x8d949c, 0.8],
    ["mushroom", new THREE.ConeGeometry(1.55, 1.5, 10), 0xd94f3d, 1.25],
    ["flower", new THREE.SphereGeometry(0.72, 6, 5), 0xef6fae, 1.15],
    ["pot", new THREE.CylinderGeometry(1.15, 0.85, 1.7, 9), 0xc4653a, 0.85],
  ];
  for (const [kind, geometry, color, lift] of simpleKinds) {
    const material = new THREE.MeshStandardMaterial({
      color, roughness: 0.88, flatShading: kind === "rock",
    });
    for (const items of chunksOf(byKind(kind))) {
      const mesh = new THREE.InstancedMesh(geometry, material, items.length);
      items.forEach(({ segment, sprite }, i) => {
        const point = world.pointAt(segment.index * race.SEGMENT_LENGTH, sprite.offset);
        setInstance(mesh, i, { ...point, y: point.y + lift * sprite.scale }, sprite.scale, segment.index * 0.37);
      });
      mesh.castShadow = kind === "rock" || kind === "bush";
      mesh.userData.segmentRange = [items[0].segment.index, items[items.length - 1].segment.index];
      if (mesh.computeBoundingSphere) mesh.computeBoundingSphere();
      group.add(mesh);
    }
  }

  for (const { segment, sprite } of byKind("sign")) {
    const point = world.pointAt(segment.index * race.SEGMENT_LENGTH, sprite.offset);
    const sign = new THREE.Group();
    sign.position.set(point.x, point.y, point.z);
    sign.rotation.y = -point.heading;
    const post = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.22, 5.4, 8),
      new THREE.MeshStandardMaterial({ color: 0x6d4a26, roughness: 0.9 }),
    );
    post.position.y = 2.7;
    const board = new THREE.Mesh(
      new THREE.BoxGeometry(7.2, 2.2, 0.28),
      new THREE.MeshStandardMaterial({
        map: textTexture(sprite.text || "", "#ffcf4d", "#4a2c04"),
        roughness: 0.65,
      }),
    );
    board.position.y = 5.6;
    board.castShadow = true;
    board.name = "sign-board";
    sign.add(post, board);
    group.add(sign);
  }
  return group;
}

function buildBackdrop(world) {
  const group = new THREE.Group();
  const xs = world.points.map((p) => p.x);
  const zs = world.points.map((p) => p.z);
  const centerX = (Math.min(...xs) + Math.max(...xs)) / 2;
  const centerZ = (Math.min(...zs) + Math.max(...zs)) / 2;
  const hills = new THREE.InstancedMesh(
    new THREE.ConeGeometry(1, 1, 7),
    new THREE.MeshStandardMaterial({ color: 0x7fa38d, roughness: 1, flatShading: true }),
    18,
  );
  for (let i = 0; i < 18; i++) {
    const angle = i / 18 * Math.PI * 2;
    const radius = 1320 + (i % 4) * 150;
    setInstance(hills, i, {
      x: centerX + Math.cos(angle) * radius,
      y: 18,
      z: centerZ + Math.sin(angle) * radius,
    }, 330 + (i % 3) * 80, angle, 150 + (i % 5) * 26);
  }
  group.add(hills);
  const puffs = new THREE.InstancedMesh(
    new THREE.SphereGeometry(1, 7, 5),
    new THREE.MeshStandardMaterial({
      color: 0xffffff, roughness: 1, transparent: true, opacity: 0.88, flatShading: true,
    }),
    88,
  );
  let puffIndex = 0;
  for (let i = 0; i < 22; i++) {
    const angle = i * 2.399;
    const radius = 520 + (i % 6) * 120;
    const cx = centerX + Math.cos(angle) * radius;
    const cy = 155 + (i % 4) * 22;
    const cz = centerZ + Math.sin(angle) * radius;
    for (let j = 0; j < 4; j++) {
      const scale = 13 + j * 3;
      setInstance(puffs, puffIndex++, {
        x: cx + j * 15 - 22, y: cy + (j % 2) * 4, z: cz,
      }, scale, angle, scale * 0.48);
    }
  }
  group.add(puffs);
  return group;
}

function buildTrackMeshes(world, race, track3d) {
  const group = new THREE.Group();

  const roadMaterial = new THREE.MeshStandardMaterial({ map: roadTexture(), roughness: 0.82 });
  const cliffMaterial = new THREE.MeshStandardMaterial({
    color: 0x8a6f52, roughness: 1, flatShading: true, side: THREE.DoubleSide,
  });
  const chunkRows = 64;
  for (const zone of track3d.SCENERY_ZONES) {
    const terrainMaterial = new THREE.MeshStandardMaterial({ map: groundTexture(zone), roughness: 1 });
    const shoulderMaterial = new THREE.MeshStandardMaterial({ color: zone.shoulder, roughness: 0.96 });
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
  const coast = track3d.SCENERY_ZONES.find((zone) => zone.id === "coast");
  const waterMaterial = new THREE.MeshStandardMaterial({
    color: 0x2e8fb8, roughness: 0.32, metalness: 0.05, transparent: true, opacity: 0.88,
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
  chunkedInstanced(group, piers, new THREE.CylinderGeometry(1.05, 1.35, 7.5, 9),
    new THREE.MeshStandardMaterial({ color: 0x9aa3a8, roughness: 0.82 }), (mesh, i, item) => {
      const point = world.pointAt(item.segment * race.SEGMENT_LENGTH, item.offset, -3.4);
      setInstance(mesh, i, point, 1, item.segment);
    }, { name: "bridge-pier" });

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
  group.add(postMesh);

  const checker = new THREE.MeshStandardMaterial({ map: checkerTexture(), roughness: 0.75 });
  for (const segment of [world.start.segment, world.finish.segment]) {
    const line = orientedPlane(world, segment * race.SEGMENT_LENGTH, 0, 42, 4, 0.07);
    line.material = checker;
    line.receiveShadow = true;
    group.add(line);
  }
  group.add(buildGantry(world, race, 20, "极速蜗牛", "#176b45"));
  group.add(buildGantry(world, race, world.finish.segment, "终 点", "#17251c"));
  const environment = buildEnvironmentZones(world, race, track3d);
  group.add(environment.group);
  group.add(buildGuardrails(world, race));
  group.add(buildDangerSigns(world, race, track3d));
  group.add(buildScenery(world, race, track3d));
  group.add(buildBackdrop(world));
  return { group, boostMaterial, boostPads, sceneryPlan: environment.sceneryPlan };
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
  scene.background = new THREE.Color(0x79bde8);
  scene.fog = new THREE.Fog(0xcfe8dd, 260, 1050);
  const camera = new THREE.PerspectiveCamera(62, 1, 0.1, 1800);

  const hemisphere = new THREE.HemisphereLight(0xd9f2ff, 0x4d7a45, 1.5);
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
  const sun = new THREE.DirectionalLight(0xfff2cf, 2.5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.left = -70;
  sun.shadow.camera.right = 70;
  sun.shadow.camera.top = 70;
  sun.shadow.camera.bottom = -70;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 260;
  scene.add(sun, sun.target);

  const track = buildTrackMeshes(world, race, track3d);
  scene.add(track.group);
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
      const point = world.pointAt(descriptor.position, descriptor.x, onShortcut ? 0.58 : 0.04);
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
      const before = quality.tier;
      quality.sample(now - lastFrameAt);
      if (quality.tier !== before) {
        applyQuality();
        resize(viewport.width, viewport.height);
      }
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
    renderer.render(scene, camera);
  }

  return {
    render,
    resize,
    setQualityMode,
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
        currentZone: lastState ? track3d.zoneAt(Math.floor(lastState.position / race.SEGMENT_LENGTH)).id : null,
        instancedMeshes,
        instancedInstances,
        triangles: renderer.info.render.triangles,
        snails: snails.size,
        nanGeometries,
        qualityTier: quality.tier,
        qualityMode: quality.mode,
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
