import test from "node:test";
import assert from "node:assert/strict";
import { checkFrom, dueStart } from "../schedule.js";

const at = (...parts) => +new Date(2026, 11, ...parts); // December 25 is a Friday
const schedule = (over) => ({ enabled: true, days: [0, 1, 2, 3, 4, 5, 6], startTime: "06:00", lastRun: null, ...over });
const due = (over, since, now) => dueStart(schedule(over), since, now);

test("a start is found once, by the check that passes it", () => {
  assert.equal(due({}, at(25, 5, 59, 58), at(25, 6, 0, 3)), at(25, 6, 0));
  assert.equal(due({}, at(25, 5, 59, 58), at(25, 6, 0, 0)), at(25, 6, 0));
  assert.equal(due({}, at(25, 6, 0, 0), at(25, 6, 0, 5)), null);
  assert.equal(due({}, at(25, 5, 59, 50), at(25, 5, 59, 59)), null);
});

test("a slow check still finds the starts it ran past", () => {
  assert.equal(due({ startTime: "06:01" }, at(25, 6, 0, 55), at(25, 6, 2, 10)), at(25, 6, 1));
  assert.equal(due({ startTime: "23:59" }, at(25, 23, 58, 50), at(26, 0, 0, 30)), at(25, 23, 59));
  assert.equal(due({ startTime: "23:59", days: [6] }, at(25, 23, 58, 50), at(26, 0, 0, 30)), null);
});

test("nothing is due when it is off, on another day, already run or has no time", () => {
  const window = [at(25, 5, 59), at(25, 6, 1)];
  assert.equal(due({ enabled: false }, ...window), null);
  assert.equal(due({ days: [1] }, ...window), null);
  assert.equal(due({ days: [5] }, ...window), at(25, 6, 0));
  assert.equal(due({ lastRun: at(25, 6, 0, 2) / 1000 }, ...window), null);
  assert.equal(due({ lastRun: at(24, 6, 0, 2) / 1000 }, ...window), at(25, 6, 0));
  assert.equal(due({ startTime: "" }, ...window), null);
  assert.equal(dueStart(undefined, ...window), null);
});

test("clock changes do not replay old starts or stop new ones", () => {
  const limit = 600000;
  const now = at(25, 12, 0, 30);
  const minute = at(25, 12, 0) - 1;
  assert.equal(checkFrom(now - 45000, now, limit), now - 45000);
  assert.equal(checkFrom(at(1, 0, 0), now, limit), now - limit);
  assert.equal(checkFrom(at(30, 0, 0), now, limit), minute);
});

test("a schedule turned on during its minute still runs, but not one turned on later", () => {
  const check = (now) => due({}, checkFrom(now - 5000, now, 600000), now);
  assert.equal(check(at(25, 6, 0, 40)), at(25, 6, 0));
  assert.equal(check(at(25, 6, 1, 10)), null);
});
