import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";

test("unchanged polls leave the controls alone while the clock still updates them", async (t) => {
  const start = new Date(2026, 5, 10, 23, 59, 17).getTime();
  t.mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now: start });
  const schedules = {
    one: { name: "Beds", enabled: true, days: [4], startTime: "07:00", tasks: [], lastRun: start / 1000 },
  };
  const history = [{ timestamp: start / 1000 + 15, event: "Started", zones: [2], reason: "Remote" }];
  const tasks = [];
  const replies = { schedules, "history?limit=250": history, tasks: { tasks } };

  // Exercise the real refresh loop with only the controls present, before the yard arrives.
  let writes = 0;
  let online = true;
  const element = () => ({
    dataset: {}, children: [], classList: { add() {}, toggle() {} },
    addEventListener() {},
    querySelectorAll: () => [],
    append(...children) { this.children.push(...children); },
    appendChild(child) { this.append(child); return child; },
    get lastChild() { return this.children.at(-1); },
    replaceChildren(...children) { this.children = children; writes++; },
    setAttribute() { writes++; },
  });
  const nodes = {};
  const get = (id) => (nodes[id] ??= element());
  const globals = {
    addEventListener() {},
    location: { pathname: "/" },
    matchMedia: () => ({ matches: false }),
    document: { ...element(), body: element(), createElement: element, getElementById: get },
    localStorage: { getItem: () => JSON.stringify({ schedules, history }), setItem() { writes++; } },
    async fetch(path) {
      if (path === "/api/yard") return new Promise(() => {});
      if (path === "/api/tasks" && !online) return { ok: false, status: 503 };
      return { ok: true, json: () => structuredClone(replies[path.slice(5)]) };
    },
  };
  for (const [key, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key]);
  }
  await import("../public/scripts/index.js");
  const advance = async (seconds) => {
    t.mock.timers.tick(seconds * 1000);
    await setImmediate();
  };
  await advance(0);
  assert.equal(get("schedules").children[0].lastChild.disabled, false, "matching the cache still enables switches");
  const row = () => get("history").children[0].lastChild.children[0].children[1].textContent;
  assert.equal(row(), "Zone 2 queued");
  writes = 0;
  await advance(14);
  assert.equal(writes, 0, "no changes across ticks and a complete poll");
  await advance(1);
  assert.equal(row(), "Zone 2 started");

  tasks.push({ startTime: start / 1000 - 33, runTime: 2, zones: [2] });
  await advance(11);
  assert.equal(get("detail").textContent, "2 min left");
  await advance(1);
  assert.equal(get("detail").textContent, "1 min left");
  await advance(16);
  assert.equal(get("history").children[0].children[0].textContent, "Yesterday");
  assert.equal(get("schedules").children[0].children[0].lastChild.textContent, "Last ran yesterday");
  await advance(44);
  assert.equal(get("detail").textContent, "Finishing");
  tasks.pop();
  await advance(10);
  assert.equal(get("detail").textContent, "Beds runs today at 7:00 AM");

  // Losing and regaining the connection matters even when both task lists are empty.
  const errors = t.mock.method(console, "error", () => {});
  online = false;
  await advance(10);
  assert.equal(get("zones").children[0].disabled, true);
  online = true;
  await advance(10);
  assert.equal(get("zones").children[0].disabled, false);
  assert.equal(errors.mock.callCount(), 1);
});
