(function () {
  "use strict";
  const { createRace, startRace, restartRace, stepRace } = window.TurboRace;
  const path = document.getElementById("race-path");
  const snail = document.getElementById("snail");
  const status = document.getElementById("race-status");
  const time = document.getElementById("race-time");
  const startButton = document.getElementById("start-button");
  const restartButton = document.getElementById("restart-button");
  const track = document.getElementById("track");
  const active = new Set();
  let state = createRace();
  let lastFrame = null;

  const input = () => ({
    left: [...active].some((x) => x.endsWith(":left")),
    right: [...active].some((x) => x.endsWith(":right")),
    drift: [...active].some((x) => x.endsWith(":drift")),
  });

  function render() {
    const length = path.getTotalLength();
    const at = path.getPointAtLength(length * state.progress);
    const ahead = path.getPointAtLength(length * Math.min(1, state.progress + 0.004));
    const behind = path.getPointAtLength(length * Math.max(0, state.progress - 0.004));
    const dx = ahead.x - behind.x, dy = ahead.y - behind.y;
    const size = Math.hypot(dx, dy) || 1;
    const x = at.x + (-dy / size) * state.lane * 24;
    const y = at.y + (dx / size) * state.lane * 24;
    const angle = Math.atan2(dy, dx) * 180 / Math.PI;
    snail.setAttribute("transform", `translate(${x} ${y}) rotate(${angle}) scale(.58) translate(-60 -28)`);
    time.textContent = `${(state.elapsedMs / 1000).toFixed(2)} 秒 · ${Math.round(state.progress * 100)}%`;
    startButton.disabled = state.phase !== "ready";
    status.textContent = state.phase === "ready" ? "准备好后开始比赛"
      : state.phase === "finished" ? `到达终点！用时 ${(state.elapsedMs / 1000).toFixed(2)} 秒`
      : state.boostSeconds > 0 ? "绿色加速箭头生效中"
      : state.shortcutTaken ? "已走近道，继续冲向终点" : "自动前进中，调整走线";
  }

  function frame(now) {
    if (lastFrame !== null && state.phase === "running") {
      state = stepRace(state, input(), Math.min(0.05, (now - lastFrame) / 1000));
      render();
    }
    lastFrame = now;
    requestAnimationFrame(frame);
  }

  startButton.addEventListener("click", () => { state = startRace(state); render(); });
  restartButton.addEventListener("click", () => {
    active.clear(); state = startRace(restartRace()); render();
  });

  const keys = { ArrowLeft: "left", a: "left", A: "left", ArrowRight: "right",
    d: "right", D: "right", " ": "drift" };
  window.addEventListener("keydown", (event) => {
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
    const release = () => active.delete(token);
    button.addEventListener("pointerdown", (event) => {
      event.preventDefault(); button.setPointerCapture?.(event.pointerId); active.add(token);
    });
    ["pointerup", "pointercancel", "lostpointercapture"].forEach((name) =>
      button.addEventListener(name, release));
  });

  // Phones can also hold the left or right half of the track itself.
  let trackToken = null;
  track.addEventListener("pointerdown", (event) => {
    const box = track.getBoundingClientRect();
    trackToken = `track:${event.clientX < box.left + box.width / 2 ? "left" : "right"}`;
    active.add(trackToken);
  });
  ["pointerup", "pointercancel", "pointerleave"].forEach((name) =>
    track.addEventListener(name, () => { if (trackToken) active.delete(trackToken); trackToken = null; }));

  render();
  requestAnimationFrame(frame);
})();
