import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { includesRuns, logHistory, readData, sameZones, updateData } from "../helpers.js";

// The data file path is relative, so work in a throwaway folder
process.chdir(await fs.mkdtemp(path.join(os.tmpdir(), "sprinklers-")));
await fs.mkdir("data");
await fs.writeFile("data/data.json", JSON.stringify({ schedules: {}, history: [] }));

test("overlapping saves all survive", async () => {
  await Promise.all(
    Array.from({ length: 100 }, (_, i) =>
      i % 2
        ? logHistory([i], "Started", "Remote")
        : updateData((data) => {
            data.schedules[i] = { name: `Schedule ${i}` };
          })
    )
  );
  const data = await readData();
  assert.equal(Object.keys(data.schedules).length, 50);
  assert.equal(data.history.length, 50);
});

test("a failed change saves nothing and does not block the next one", async () => {
  const before = await readData();
  await assert.rejects(
    updateData((data) => {
      data.history = [];
      throw new Error("no");
    })
  );
  assert.deepEqual(await readData(), before);
  await logHistory([1], "Stopped", "Remote");
  assert.equal((await readData()).history[0].event, "Stopped");
});

test("only the submitted runs count as having arrived", () => {
  const wanted = [{ zones: [1, 2], runTime: 15 }, { zones: [5], runTime: 35 }];
  const other = { id: 9, zones: [6], runTime: 15 };
  assert.equal(includesRuns([other], wanted), false);
  assert.equal(includesRuns([other, { zones: [2, 1], runTime: 15 }], wanted), false);
  assert.equal(includesRuns([other, { zones: [2, 1], runTime: 15 }, { zones: [5], runTime: 35 }], wanted), true);
  assert.equal(includesRuns([{ zones: [5], runTime: 35 }], [wanted[1], wanted[1]]), false);
});

test("zones match in any order", () => {
  assert.equal(sameZones([2, 1], [1, 2]), true);
  assert.equal(sameZones([1], [1, 2]), false);
  assert.equal(sameZones([1], undefined), false);
});

test("history stays newest first when a start is logged after its stop", async () => {
  const later = Math.floor(Date.now() / 1000) + 5000;
  await logHistory([4], "Stopped", "Manual", later + 60);
  await logHistory([4], "Started", "Schedule", later);
  const [first, second] = (await readData()).history;
  assert.deepEqual([first.event, second.event], ["Stopped", "Started"]);
});
