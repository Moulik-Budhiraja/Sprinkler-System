import assert from "node:assert/strict";
import test from "node:test";
import { Vector3 } from "three";
import { connectYard } from "../public/scripts/yard/scene.js";
import { sceneHour } from "../public/scripts/yard/sun.js";

// Use real cameras, controls, sprinkler geometry and frame scheduling. Only the
// browser and the commands sent to the GPU are replaced.
async function setup(t) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const canvas = Object.assign(new EventTarget(), {
    ownerDocument: new EventTarget(), style: {}, clientWidth: 960, clientHeight: 600,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 960, height: 600 }),
  });
  const frames = new Map();
  let id = 0;
  const env = {
    devicePixelRatio: 1,
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame: (callback) => {
      frames.set(++id, callback);
      return id;
    },
    cancelAnimationFrame: (key) => frames.delete(key),
  };
  for (const [name, value] of Object.entries(env)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => old ? Object.defineProperty(globalThis, name, old) : delete globalThis[name]);
  }
  let now = performance.now();
  function advance(count, step = 1000 / 60) {
    for (let i = 0; i < count; i++) {
      now += step;
      t.mock.timers.tick(Math.floor(step));
      const queue = [...frames.values()];
      frames.clear();
      assert.ok(queue.length <= 1, "at most one frame is pending");
      for (const paint of queue) paint(now);
    }
  }
  const stats = { draws: 0, pins: 0, sizes: [], overlays: 0 };
  const world = {
    sun: new Vector3(0, 1, 0), ground: 0, bounds: { x: [-4, 18], z: [-8, 22] },
    house: { x: [0, 10], z: [0, 15], y: 7 },
    latitude: 34, longitude: 45,
    spots: {
      1: [12, 6],
      2: { at: [6, -5], reach: 1.2, heads: [[5, -5], [6, -5], [7, -5]] },
    },
    async load(hour) { stats.initial = hour; },
    resize() {},
    draw(camera, hour) { stats.draws++; stats.hour = hour; },
  };
  const renderer = {
    domElement: canvas, getContext: () => ({ isContextLost: () => false }),
    compile() {}, async compileAsync() {}, setRenderTarget() {},
    setSize(width, height) {
      canvas.width = width;
      canvas.height = height;
      stats.sizes.push([width, height]);
    },
    render(scene) {
      const [mesh] = scene.children;
      if (mesh.isInstancedMesh) {
        stats.heads = mesh.visible ? mesh.count : 0;
        stats.overlays++;
      } else stats.spots = mesh.material.uniforms.count.value;
    },
  };
  const time = new Date(2026, 3, 10, 14);
  const yard = await connectYard(renderer, world, { time });
  assert.equal(stats.initial, sceneHour(time, world));
  yard.onDraw(() => stats.pins++);
  yard.resize();
  advance(10);
  assert.equal(frames.size, 0, "the idle view goes to sleep");
  assert.equal(stats.draws, 1, "the opening view renders the house once");
  return { advance, canvas, frames, stats, yard };
}

test("watering reuses the house, all heads share one draw, and drying sleeps between updates", async (t) => {
  const { advance, frames, stats, yard } = await setup(t);
  yard.show({ 1: { running: true }, 2: { running: true } }, true);
  advance(100);
  assert.equal(stats.heads, 4);
  assert.equal(stats.spots, 4);
  const steady = { ...stats };
  advance(120);
  assert.equal(stats.overlays, steady.overlays + 120);
  assert.equal(stats.draws, steady.draws);
  assert.equal(stats.pins, steady.pins);
  assert.deepEqual(stats.sizes, [[960, 600]]);

  yard.show({}, false);
  advance(180);
  assert.equal(stats.heads, 0);
  assert.equal(stats.spots, 4, "the ground is still wet");
  const wet = stats.overlays;
  advance(60);
  assert.ok(stats.overlays - wet > 0 && stats.overlays - wet < 10);
  yard.show({ 1: { picked: true } });
  assert.equal(frames.size, 1, "picking wakes the view immediately");
  advance(30);
  assert.equal(stats.heads, 1);
  yard.show({});
  advance(1800);
  assert.equal(stats.spots, 0);
  assert.equal(frames.size, 0);
  const dry = stats.overlays;
  advance(60);
  assert.equal(stats.overlays, dry);
});

test("a slow sweep temporarily lowers resolution and losing the context cancels all drawing", async (t) => {
  const { advance, canvas, frames, stats, yard } = await setup(t);
  yard.setHour(stats.hour + 2);
  advance(10, 48);
  assert.equal(canvas.width, 576);
  advance(120);
  assert.deepEqual(stats.sizes, [[960, 600], [576, 360], [960, 600]]);
  yard.show({ 1: { running: true } }, true);
  advance(10);
  assert.equal(frames.size, 1);
  canvas.dispatchEvent(new Event("webglcontextlost"));
  assert.equal(frames.size, 0);
  const last = stats.overlays;
  yard.show({});
  advance(120);
  assert.equal(stats.overlays, last);
});
