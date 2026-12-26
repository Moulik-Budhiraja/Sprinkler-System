import test from "node:test";
import assert from "node:assert/strict";
import { isNight, sceneHour, sunTimes } from "../public/scripts/yard/sun.js";
import { spread } from "../public/scripts/yard/pins.js";

// Noon in the sky where the clock says 12, whatever time zone the tests run in
const here = (date) => ({ latitude: 45, longitude: -date.getTimezoneOffset() / 4 });
const hourAt = (month, day, hour, minute = 0) => {
  const date = new Date(2026, month, day, hour, minute);
  return sceneHour(date, here(date));
};

test("days are long in summer and short in winter", () => {
  const june = new Date(2026, 5, 21, 12);
  const december = new Date(2026, 11, 21, 12);
  const long = sunTimes(june, here(june));
  const short = sunTimes(december, here(december));
  assert.ok(Math.abs(long.set - long.rise - 15.6) < 0.2);
  assert.ok(Math.abs(short.set - short.rise - 8.8) < 0.2);
});

test("a summer evening is light and a winter one is dark", () => {
  assert.equal(isNight(hourAt(5, 21, 18)), false);
  assert.equal(isNight(hourAt(11, 21, 18)), true);
  assert.equal(isNight(hourAt(11, 21, 12)), false);
  assert.ok(Math.abs(hourAt(2, 20, 12) - 12) < 0.3);
});

test("the light only ever moves forward through a day", () => {
  let before = -Infinity;
  for (let minute = 0; minute < 24 * 60; minute += 10) {
    const hour = hourAt(8, 1, 0, minute);
    assert.ok(hour >= before);
    before = hour;
  }
});

const pin = (x, y, width = 44) => ({ x, y, width, height: 44 });
const apart = (a, b) =>
  Math.abs(a.x - b.x) >= (a.width + b.width) / 2 || Math.abs(a.y - b.y) >= (a.height + b.height) / 2;
const safe = { left: 0, top: 0, right: 390, bottom: 500 };

test("zone buttons never cover each other or leave the screen", () => {
  const boxes = spread([pin(100, 100), pin(104, 102), pin(110, 98, 120), pin(-900, 40), pin(2000, 9000), pin(380, 499)], safe);
  boxes.forEach((a, i) => {
    boxes.slice(i + 1).forEach((b) => assert.ok(apart(a, b)));
    assert.ok(a.x - a.width / 2 >= 0 && a.x + a.width / 2 <= 390 && a.y - 22 >= 0 && a.y + 22 <= 500);
  });
});

test("zone buttons step off the controls", () => {
  const wall = { x: 100, y: 60, width: 200, height: 120 };
  for (const box of spread([pin(30, 100), pin(190, 20), pin(60, 60)], safe, [wall])) assert.ok(apart(box, wall));
});
