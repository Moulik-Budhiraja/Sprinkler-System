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
  const stats = { draws: 0, pins: 0, sizes: [], worldSizes: [], overlays: 0, copies: 0 };
  const world = {
    sun: new Vector3(0, 1, 0), ground: 0, bounds: { x: [-4, 18], z: [-8, 22] },
    house: { x: [0, 10], z: [0, 15], y: 7 },
    latitude: 34, longitude: 45,
    spots: {
      1: [12, 6],
      2: { at: [6, -5], reach: 1.2, heads: [[5, -5], [6, -5], [7, -5]] },
    },
    async load(hour) { stats.initial = hour; },
    frame: {},
    resize(w, h) { stats.worldSizes.push([w, h]); },
    draw(camera, hour) { stats.draws++; stats.hour = hour; stats.camera = camera; },
  };
  let target;
  const renderer = {
    domElement: canvas, getContext: () => ({ isContextLost: () => false }),
    compile() {}, async compileAsync() {},
    setRenderTarget(next) { target = next; },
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
        assert.equal(target, stats.destination, "sprinklers and ground render to the same picture");
      } else {
        const { frame, count, pixels } = mesh.material.uniforms;
        if (frame.value === world.frame) {
          stats.spots = count.value;
          stats.destination = target;
          const size = stats.worldSizes.at(-1);
          assert.deepEqual(pixels.value.toArray(), size);
          assert.deepEqual(target ? [target.width, target.height] : [canvas.width, canvas.height], size);
        } else {
          assert.equal(target, null, "present to the visible canvas");
          assert.equal(frame.value, stats.destination.texture, "copy the completed picture");
          assert.equal(count.value, 0, "draw wet areas only once");
          stats.copies++;
        }
      }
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
  assert.equal(canvas.width, 960);
  assert.deepEqual(stats.worldSizes.at(-1), [576, 360]);
  assert.ok(stats.copies > 0);
  advance(120);
  assert.deepEqual(stats.worldSizes, [[960, 600], [576, 360], [960, 600]]);
  assert.deepEqual(stats.sizes, [[960, 600]]);
  const copies = stats.copies;
  yard.show({ 1: { running: true } }, true);
  advance(10);
  assert.equal(frames.size, 1);
  assert.equal(stats.copies, copies, "full detail needs no extra pass");
  canvas.dispatchEvent(new Event("webglcontextlost"));
  assert.equal(frames.size, 0);
  const last = stats.overlays;
  yard.show({});
  advance(120);
  assert.equal(stats.overlays, last);
});

test("rotating the device during a slow sweep keeps water aligned and restores the full view", async (t) => {
  const { advance, canvas, stats, yard } = await setup(t);
  yard.show({ 2: { running: true } }, true);
  yard.setHour(stats.hour + 2);
  advance(10, 48);
  assert.ok(stats.copies > 0);
  assert.equal(stats.heads, 3);
  assert.equal(stats.spots, 3);

  canvas.clientWidth = 375;
  canvas.clientHeight = 807;
  yard.resize();
  advance(2, 40);
  assert.deepEqual(stats.worldSizes.at(-1), [225, 484]);
  assert.equal(stats.spots, 3);
  advance(120);
  assert.deepEqual(stats.sizes, [[960, 600], [375, 807]]);
  assert.deepEqual(stats.worldSizes.at(-1), [375, 807]);
  assert.equal(stats.destination, null);
  assert.equal(stats.heads, 3);
});

test("two late frames lower detail, while a slow start and one missed frame keep it sharp", async (t) => {
  const { advance, stats, yard } = await setup(t);
  yard.setHour(stats.hour + 2);
  advance(1, 280);
  advance(1, 34);
  advance(4);
  assert.equal(stats.copies, 0);
  advance(2, 23);
  assert.deepEqual(stats.worldSizes.at(-1), [576, 360]);
  advance(120);
  assert.deepEqual(stats.worldSizes.at(-1), [960, 600]);
  assert.deepEqual(stats.sizes, [[960, 600]]);
});

test("the whole yard fits on a tall phone and after rotating or opening a panel", async (t) => {
  const { advance, canvas, stats, yard } = await setup(t);
  function check(width, height, view, top, right, bottom, left) {
    canvas.clientWidth = width;
    canvas.clientHeight = height;
    yard.setView(view);
    yard.setInset({ top, right, bottom, left });
    yard.resize();
    advance(100);
    const { bounds, house, ground } = yard.place;
    for (const [box, low, high] of [[bounds, ground - 0.3, ground], [house, 0, house.y]]) {
      for (const x of box.x) for (const y of [low, high]) for (const z of box.z) {
        const point = new Vector3(x, y, z).project(stats.camera);
        const u = (point.x + 1) * width / 2;
        const v = (1 - point.y) * height / 2;
        assert.ok(u >= left - 0.01 && u <= width - right + 0.01, `${view} clipped at x=${u}`);
        assert.ok(v >= top - 0.01 && v <= height - bottom + 0.01, `${view} clipped at y=${v}`);
      }
    }
  }
  check(360, 900, "follow", 128, 10, 164, 10);
  check(360, 900, "plan", 92, 10, 96, 10);
  check(900, 360, "follow", 64, 364, 16, 20);
  check(1366, 768, "plan", 104, 40, 132, 40);
  check(390, 844, "follow", 92, 10, 425, 10);
});

test("rotating back from a tall screen restores the usual zoom range", async (t) => {
  const { advance, canvas, stats, yard } = await setup(t);
  function zoomOut() {
    canvas.dispatchEvent(Object.assign(new Event("wheel"), { clientX: 480, clientY: 300, deltaY: 5000 }));
    advance(10);
    return stats.camera.position.clone();
  }
  const limit = zoomOut();
  yard.setView("plan");
  canvas.clientWidth = 320;
  canvas.clientHeight = 960;
  yard.resize();
  advance(10);
  yard.setView("follow");
  canvas.clientWidth = 960;
  canvas.clientHeight = 600;
  yard.resize();
  advance(10);
  assert.ok(zoomOut().distanceTo(limit) < 0.001);
});
