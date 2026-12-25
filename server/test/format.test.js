import test from "node:test";
import assert from "node:assert/strict";
import {
  groupByDay,
  lastRuns,
  nextRun,
  remaining,
  repeat,
  splitTasks,
  startClock,
  stepsText,
  zoneName,
} from "../public/scripts/format.js";

const at = (...parts) => new Date(...parts);
const seconds = (date) => Math.floor(date / 1000);
const friday = at(2026, 11, 25, 18, 0);
const schedule = (over) => ({
  name: "Trees",
  days: [0, 1, 2, 3, 4, 5, 6],
  startTime: "07:00",
  enabled: true,
  tasks: [],
  ...over,
});

test("zones read naturally and in order", () => {
  assert.equal(zoneName([5]), "Zone 5");
  assert.equal(zoneName([6, 1]), "Zones 1, 6");
  assert.equal(
    stepsText([{ zones: [5], runTime: 35 }, { zones: [2, 1], runTime: 10 }]),
    "Zone 5 for 35 min, then zones 1, 2 for 10 min"
  );
});

test("clock covers midnight, noon and missing times", () => {
  assert.equal(startClock("00:05"), "12:05 AM");
  assert.equal(startClock("12:00"), "12:00 PM");
  assert.equal(startClock("23:59"), "11:59 PM");
  assert.equal(startClock(""), "No time");
});

test("days are summarised", () => {
  assert.equal(repeat([6, 5, 4, 3, 2, 1, 0]), "every day");
  assert.equal(repeat([1, 2, 3, 4, 5]), "weekdays");
  assert.equal(repeat([0, 6]), "weekends");
  assert.equal(repeat([3, 1]), "Mon, Wed");
  assert.equal(repeat([2]), "Tuesdays");
  assert.equal(repeat([]), "no days");
});

test("next run picks the soonest schedule that is on", () => {
  assert.equal(nextRun({}, friday), "No schedules");
  assert.equal(nextRun({ a: schedule({ enabled: false }) }, friday), "All schedules are off");
  assert.equal(nextRun({ a: schedule({ days: [] }) }, friday), "All schedules are off");
  assert.equal(nextRun({ a: schedule() }, friday), "Trees runs tomorrow at 7:00 AM");
  assert.equal(nextRun({ a: schedule({ startTime: "19:30" }) }, friday), "Trees runs today at 7:30 PM");
  assert.equal(nextRun({ a: schedule({ days: [1] }) }, friday), "Trees runs Monday at 7:00 AM");
  assert.equal(nextRun({ a: schedule({ days: [5] }) }, friday), "Trees runs next Friday at 7:00 AM");
  assert.equal(
    nextRun({ a: schedule(), b: schedule({ name: "Lawn", startTime: "06:00" }) }, friday),
    "Lawn runs tomorrow at 6:00 AM"
  );
});

test("time left stays within the run even if the clocks disagree", () => {
  const start = seconds(friday);
  const task = { startTime: start, runTime: 20 };
  assert.deepEqual(remaining(task, +friday + 5 * 60000), { minutes: 15, fraction: 0.75 });
  assert.deepEqual(remaining(task, +friday - 60 * 60000), { minutes: 20, fraction: 1 });
  assert.deepEqual(remaining(task, +friday + 60 * 60000), { minutes: 0, fraction: 0 });
});

test("tasks without a start time are queued", () => {
  const { running, queued } = splitTasks([{ id: 1, startTime: 5 }, { id: 2, startTime: 0 }]);
  assert.deepEqual([running.length, queued.length], [1, 1]);
});

test("last run ignores stops and runs that have not happened", () => {
  const now = +friday;
  assert.deepEqual(
    lastRuns(
      [
        { timestamp: seconds(friday) + 600, zones: [2], event: "Started" },
        { timestamp: seconds(friday) - 10, zones: [5], event: "Stopped" },
        { timestamp: seconds(friday) - 600, zones: [5, 6], event: "Started" },
        { timestamp: seconds(friday) - 9000, zones: [5], event: "Started" },
      ],
      now
    ),
    { 5: seconds(friday) - 600, 6: seconds(friday) - 600 }
  );
});

test("history groups by day and marks what is still to come", () => {
  const entry = (date, event, reason) => ({ timestamp: seconds(date), zones: [5], event, reason });
  const groups = groupByDay(
    [
      entry(at(2026, 11, 25, 18, 20), "Started", "Schedule"),
      entry(at(2026, 11, 25, 7, 0), "Started", "Remote"),
      entry(at(2026, 11, 24, 7, 0), "Stopped", "Manual"),
      entry(at(2025, 9, 1, 7, 0), "Started", "Home Assistant"),
    ],
    friday
  );
  assert.deepEqual(groups.map((g) => g.label), ["Today", "Yesterday", "Oct 1, 2025"]);
  assert.deepEqual(groups[0].entries.map((e) => e.text), ["Zone 5 queued", "Zone 5 started"]);
  assert.deepEqual(groups.flatMap((g) => g.entries.map((e) => e.source)), ["Schedule", "App", "Controller", "Home Assistant"]);
});
