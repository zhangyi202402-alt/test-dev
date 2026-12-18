/*
 * Lighting, atmosphere, particles and quality tiers for Issue #22.
 *
 * Kept separate from renderer3d.js scenery construction so scene work
 * (#21) and effects/quality work can proceed in parallel.  Everything
 * here is read-only with respect to race state: effects follow the
 * physics, they never change it.
 */

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export const TIER_ORDER = ["low", "medium", "high"];

export const QUALITY_TIERS = {
  high: {
    pixelRatioCap: 1.6,
    shadows: true,
    shadowMapSize: 2048,
    shadowExtent: 85,
    particleBudget: 420,
    fogNear: 300,
    fogFar: 1250,
    cameraFar: 1900,
    exposure: 1.06,
  },
  medium: {
    pixelRatioCap: 1.25,
    shadows: true,
    shadowMapSize: 1024,
    shadowExtent: 70,
    particleBudget: 240,
    fogNear: 260,
    fogFar: 1050,
    cameraFar: 1600,
    exposure: 1.04,
  },
  low: {
    pixelRatioCap: 0.85,
    shadows: false,
    shadowMapSize: 512,
    shadowExtent: 48,
    particleBudget: 120,
    fogNear: 220,
    fogFar: 820,
    cameraFar: 1250,
    exposure: 1.02,
  },
};

export function normalizeQualityMode(value) {
  const mode = String(value || "auto").toLowerCase();
  return ["auto", "high", "medium", "low"].includes(mode) ? mode : "auto";
}

export function initialTier(hints = {}) {
  // #46 (user-confirmed scheme 1): everyone starts on the finest
  // picture.  Device hints no longer pre-downgrade anyone; sustained
  // slow frames only raise a one-time prompt (see controller below).
  void hints;
  return "high";
}

/*
 * Quality (#46, user-confirmed scheme 1): the default "auto" mode
 * locks the finest tier and NEVER silently downgrades.  Sustained
 * slow frames (~0.9 s of >34 ms frames, same threshold/hysteresis
 * as the old auto logic) only set promptPending so the UI can ask
 * once: keep finest, or switch to smooth.  Only the player's own
 * choice (chooseSmooth / a manual mode) lowers the tier.  Manual
 * modes (high/medium/low, e.g. ?quality=) pin a tier, no prompt.
 */
export function createQualityController({ mode = "auto", tier = "high" } = {}) {
  let currentMode = normalizeQualityMode(mode);
  let currentTier = currentMode === "auto" ? "high"
    : TIER_ORDER.includes(tier) && currentMode === tier ? tier : currentMode;
  let slowMs = 0;
  let promptPending = false;
  let promptDismissed = false;
  let emaMs = 0;

  return {
    get mode() { return currentMode; },
    get tier() { return currentTier; },
    get settings() { return QUALITY_TIERS[currentTier]; },
    get fps() { return emaMs > 0 ? Math.round(1000 / emaMs) : 0; },
    get promptPending() { return promptPending; },
    sample(frameMs) {
      if (!Number.isFinite(frameMs) || frameMs <= 0 || frameMs > 1000) return currentTier;
      emaMs = emaMs === 0 ? frameMs : emaMs * 0.92 + frameMs * 0.08;
      if (currentMode !== "auto" || promptDismissed || promptPending) return currentTier;
      if (frameMs > 34) {
        slowMs += frameMs;
        if (slowMs >= 900) promptPending = true;
      } else if (frameMs < 20) {
        slowMs = Math.max(0, slowMs - frameMs * 2);
      } else {
        slowMs = Math.max(0, slowMs - frameMs);
      }
      return currentTier;
    },
    // Player chose "keep finest": no downgrade, no more prompts
    // this session (settings can still switch to smooth later).
    dismissPrompt() {
      promptPending = false;
      promptDismissed = true;
      slowMs = 0;
      return currentTier;
    },
    // Player chose "smooth": only now does the tier drop.
    chooseSmooth() {
      promptPending = false;
      promptDismissed = true;
      slowMs = 0;
      currentMode = "medium";
      currentTier = "medium";
      return currentTier;
    },
    setMode(nextMode) {
      currentMode = normalizeQualityMode(nextMode);
      currentTier = currentMode === "auto" ? "high" : currentMode;
      slowMs = 0;
      promptPending = false;
      promptDismissed = false;
      return currentTier;
    },
    resetTiming() {
      // Returning from background / resize / context restore must
      // not look like slow frames and must not trigger the prompt.
      slowMs = 0;
    },
  };
}

/* Pure mapping from race state to effect intensities (0..1-ish). */
export function effectState(state) {
  const zero = { smoke: 0, sparks: 0, dust: 0, speedLines: 0, shake: 0, fovBoost: 0 };
  if (!state || state.phase !== "running") return zero;
  const ratio = clamp((state.speed || 0) / (state.maxSpeed || 8600), 0, 1.4);
  const boosting = (state.boostSeconds || 0) > 0;
  return {
    smoke: state.drifting ? clamp(0.45 + (state.driftCharge || 0) * 0.45, 0, 1) : 0,
    sparks: boosting ? clamp(0.6 + ratio * 0.35, 0, 1) : 0,
    dust: state.surface === "grass" && state.speed > 1200
      ? clamp(0.35 + ratio * 0.6, 0, 1) : 0,
    speedLines: clamp((ratio - 0.72) / 0.55, 0, 1),
    shake: state.surface === "grass" && state.speed > 900 ? 0.55
      : state.drifting ? 0.22 : boosting ? 0.14 : 0,
    fovBoost: boosting ? 3.5 : 0,
  };
}

/* Fixed-capacity particle pool; spawning past budget recycles oldest. */
export function createParticlePool(budget = 240) {
  let cap = Math.max(0, Math.floor(budget));
  const items = [];
  return {
    get alive() { return items.length; },
    get budget() { return cap; },
    setBudget(next) {
      cap = Math.max(0, Math.floor(next));
      while (items.length > cap) items.shift();
    },
    spawn(particle) {
      if (cap === 0) return;
      if (items.length >= cap) items.shift();
      items.push({ age: 0, life: 1, vx: 0, vy: 0, vz: 0, ...particle });
    },
    update(dt) {
      for (let i = items.length - 1; i >= 0; i--) {
        const p = items[i];
        p.age += dt;
        if (p.age >= p.life) {
          items.splice(i, 1);
          continue;
        }
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        p.vy += (p.gravity || 0) * dt;
        const drag = Math.max(0, 1 - (p.drag || 0) * dt);
        p.vx *= drag;
        p.vz *= drag;
      }
      return items;
    },
    items: () => items,
    clear() { items.length = 0; },
  };
}

// B47: puffy multi-lobe smoke sprite, warm white core.
function softDotTexture(THREE) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 96;
  const ctx = canvas.getContext("2d");
  const lobes = [[48, 52, 30], [32, 42, 20], [64, 42, 21], [48, 34, 19], [38, 62, 17], [60, 62, 17]];
  for (const [x, y, r] of lobes) {
    const gradient = ctx.createRadialGradient(x, y, 1, x, y, r);
    gradient.addColorStop(0, "rgba(255,252,244,.85)");
    gradient.addColorStop(0.6, "rgba(255,250,238,.38)");
    gradient.addColorStop(1, "rgba(255,250,238,0)");
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  return new THREE.CanvasTexture(canvas);
}

// B48: four-point star sparkle sprite for boost sparks.
function sparkTexture(THREE) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext("2d");
  const gradient = ctx.createRadialGradient(32, 32, 1, 32, 32, 30);
  gradient.addColorStop(0, "rgba(255,255,255,1)");
  gradient.addColorStop(0.35, "rgba(255,255,255,.55)");
  gradient.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.moveTo(32, 1);
  ctx.quadraticCurveTo(36, 26, 63, 32);
  ctx.quadraticCurveTo(36, 38, 32, 63);
  ctx.quadraticCurveTo(28, 38, 1, 32);
  ctx.quadraticCurveTo(28, 26, 32, 1);
  ctx.fill();
  return new THREE.CanvasTexture(canvas);
}

function buildSky(THREE) {
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      topColor: { value: new THREE.Color(0x2f9be8) },
      midColor: { value: new THREE.Color(0x8fd0f2) },
      horizonColor: { value: new THREE.Color(0xfdeec9) },
      sunDirection: { value: new THREE.Vector3(0.45, 0.62, 0.35).normalize() },
      sunColor: { value: new THREE.Color(0xfff3c4) },
    },
    vertexShader: `
      varying vec3 vDirection;
      void main() {
        vDirection = normalize(position);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      varying vec3 vDirection;
      uniform vec3 topColor;
      uniform vec3 midColor;
      uniform vec3 horizonColor;
      uniform vec3 sunDirection;
      uniform vec3 sunColor;
      void main() {
        float h = clamp(vDirection.y, -0.08, 1.0);
        vec3 color = mix(horizonColor, midColor, smoothstep(0.0, 0.22, h));
        color = mix(color, topColor, smoothstep(0.18, 0.75, h));
        float sunAmount = max(dot(normalize(vDirection), sunDirection), 0.0);
        color += sunColor * (pow(sunAmount, 900.0) * 1.15
          + pow(sunAmount, 180.0) * 0.55 + pow(sunAmount, 6.0) * 0.14);
        gl_FragColor = vec4(color, 1.0);
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(900, 24, 14), material);
  sky.name = "sky-dome";
  sky.renderOrder = -10;
  sky.frustumCulled = false;
  return sky;
}

function buildPoints(THREE, texture, { size, opacity, blending, color }) {
  const max = QUALITY_TIERS.high.particleBudget;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(max * 3), 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(max * 3), 3));
  geometry.setDrawRange(0, 0);
  const material = new THREE.PointsMaterial({
    size,
    map: texture,
    transparent: true,
    opacity,
    depthWrite: false,
    vertexColors: true,
    blending,
    color,
    sizeAttenuation: true,
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = 6;
  return points;
}

function writePoints(points, items) {
  const position = points.geometry.attributes.position;
  const color = points.geometry.attributes.color;
  items.forEach((p, i) => {
    position.setXYZ(i, p.x, p.y, p.z);
    const fade = clamp(1 - p.age / p.life, 0, 1);
    color.setXYZ(i, p.r * fade, p.g * fade, p.b * fade);
  });
  points.geometry.setDrawRange(0, items.length);
  position.needsUpdate = true;
  color.needsUpdate = true;
}

/*
 * Scene-side effects: gradient sky with sun glow, drift smoke, grass
 * dust, boost sparks and peripheral speed lines.  Spawn positions are
 * supplied by the renderer from the same world mapping as the snails.
 */
export function createEffects(THREE, scene) {
  const sky = buildSky(THREE);
  scene.add(sky);
  const texture = softDotTexture(THREE);
  const smokePoints = buildPoints(THREE, texture, {
    size: 3.1, opacity: 0.3, blending: THREE.NormalBlending, color: 0xffffff,
  });
  const sparkPoints = buildPoints(THREE, sparkTexture(THREE), {
    size: 1.5, opacity: 0.95, blending: THREE.AdditiveBlending, color: 0xffffff,
  });
  scene.add(smokePoints, sparkPoints);

  const lineCount = 56;
  const lineGeometry = new THREE.BufferGeometry();
  lineGeometry.setAttribute(
    "position", new THREE.BufferAttribute(new Float32Array(lineCount * 6), 3),
  );
  lineGeometry.setAttribute(
    "color", new THREE.BufferAttribute(new Float32Array(lineCount * 6), 3),
  );
  const speedLines = new THREE.LineSegments(lineGeometry, new THREE.LineBasicMaterial({
    transparent: true, opacity: 0, depthWrite: false,
    vertexColors: true, blending: THREE.AdditiveBlending,
  }));
  speedLines.frustumCulled = false;
  speedLines.renderOrder = 7;
  scene.add(speedLines);

  const smoke = createParticlePool(QUALITY_TIERS.medium.particleBudget);
  const sparks = createParticlePool(QUALITY_TIERS.medium.particleBudget);
  let seed = 246813579;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  let smokeAccumulator = 0;
  let sparkAccumulator = 0;
  let budgetScale = 1;

  function setBudget(total) {
    smoke.setBudget(Math.round(total * 0.62));
    sparks.setBudget(Math.round(total * 0.38));
    budgetScale = clamp(total / QUALITY_TIERS.high.particleBudget, 0.2, 1);
  }
  setBudget(QUALITY_TIERS.medium.particleBudget);

  function spawnSmoke(origin, forward, right, intensity, dusty) {
    const side = rand() > 0.5 ? 1 : -1;
    smoke.spawn({
      x: origin.x - forward.x * 3.2 + right.x * side * (1.4 + rand()),
      y: origin.y + 0.45 + rand() * 0.5,
      z: origin.z - forward.z * 3.2 + right.z * side * (1.4 + rand()),
      vx: -forward.x * (2 + rand() * 3) + right.x * side * (1 + rand() * 2),
      vy: 1.1 + rand() * 1.6,
      vz: -forward.z * (2 + rand() * 3) + right.z * side * (1 + rand() * 2),
      life: 0.55 + rand() * 0.65,
      drag: 1.4,
      r: dusty ? 0.78 : 0.98,
      g: dusty ? 0.62 : 0.96,
      b: dusty ? 0.38 : 0.92,
      intensity,
    });
  }

  function spawnSpark(origin, forward, right) {
    const side = (rand() - 0.5) * 3.4;
    sparks.spawn({
      x: origin.x - forward.x * 3.6 + right.x * side,
      y: origin.y + 0.7 + rand() * 2.2,
      z: origin.z - forward.z * 3.6 + right.z * side,
      vx: -forward.x * (9 + rand() * 9),
      vy: 0.6 + rand() * 2.2,
      vz: -forward.z * (9 + rand() * 9),
      life: 0.32 + rand() * 0.4,
      gravity: -2.5,
      // Mint and gold sparkles alternate (#44 candy accents).
      ...(rand() > 0.45
        ? { r: 0.35, g: 1.0, b: 0.6 }
        : { r: 1.0, g: 0.82, b: 0.35 }),
    });
  }

  function updateSpeedLines(camera, forward, right, intensity, clock) {
    const position = speedLines.geometry.attributes.position;
    speedLines.material.opacity = intensity * 0.5;
    if (intensity <= 0.01) {
      speedLines.geometry.setDrawRange(0, 0);
      return;
    }
    for (let i = 0; i < lineCount; i++) {
      const angle = (i / lineCount) * Math.PI * 2 + Math.sin(i * 12.9898) * 0.4;
      const radius = 13 + (i % 5) * 3.2;
      const travel = ((clock * 46 + i * 7.3) % 34);
      const cx = camera.position.x + forward.x * (16 + travel)
        + right.x * Math.cos(angle) * radius;
      const cy = camera.position.y + Math.sin(angle) * radius * 0.55 + 1.5;
      const cz = camera.position.z + forward.z * (16 + travel)
        + right.z * Math.cos(angle) * radius;
      const length = 2.2 + intensity * 4.5;
      position.setXYZ(i * 2, cx, cy, cz);
      position.setXYZ(i * 2 + 1, cx - forward.x * length, cy, cz - forward.z * length);
      // Head bright mint-white, tail fades out (additive blending).
      const color = speedLines.geometry.attributes.color;
      color.setXYZ(i * 2, 0.75, 1.0, 0.92);
      color.setXYZ(i * 2 + 1, 0.05, 0.12, 0.1);
    }
    speedLines.geometry.setDrawRange(0, lineCount * 2);
    position.needsUpdate = true;
    speedLines.geometry.attributes.color.needsUpdate = true;
  }

  return {
    setBudget,
    update({ state, dt, clock, origin, forward, right, camera }) {
      sky.position.copy(camera.position);
      const fx = effectState(state);
      const step = clamp(dt || 0, 0, 0.05);
      if (step > 0 && origin) {
        smokeAccumulator += (fx.smoke * 46 + fx.dust * 38) * budgetScale * step;
        while (smokeAccumulator >= 1) {
          smokeAccumulator -= 1;
          spawnSmoke(origin, forward, right, Math.max(fx.smoke, fx.dust), fx.dust > fx.smoke);
        }
        sparkAccumulator += fx.sparks * 70 * budgetScale * step;
        while (sparkAccumulator >= 1) {
          sparkAccumulator -= 1;
          spawnSpark(origin, forward, right);
        }
      }
      writePoints(smokePoints, smoke.update(step));
      writePoints(sparkPoints, sparks.update(step));
      updateSpeedLines(camera, forward, right, fx.speedLines, clock);
      return fx;
    },
    stats: () => ({
      smokeParticles: smoke.alive,
      sparkParticles: sparks.alive,
      particleBudget: smoke.budget + sparks.budget,
    }),
  };
}
