import express from "express";
import bodyParser from "body-parser";
import compression from "compression";
import path from "path";
import { fileURLToPath } from "url";
import fs from "fs/promises";
import { existsSync } from "fs";
import { createHash } from "crypto";
import { v4 as uuid4 } from "uuid";
import { includesRuns, logHistory, readData, updateData } from "./helpers.js";
import { checkFrom, dueStart } from "./schedule.js";
import { savePath } from "./constants.js";
import { threeModules } from "./modules.js";
import dotenv from "dotenv";
dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const port = process.env.PORT || 5000;

const microcontrollerHost = `http://${process.env.MICROCONTROLLER_HOST}`;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Every controller call goes through here: always bounded, never left hanging.
// Only reads are retried, since a write may have landed even if its reply was lost.
async function controller(path, init = {}) {
  const attempts = init.method ? 1 : 3;

  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(microcontrollerHost + path, {
        ...init,
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok && response.status !== 404) throw new Error(`controller replied ${response.status}`);
      return await response.json();
    } catch (err) {
      if (attempt >= attempts) throw err;
      await wait(1000);
    }
  }
}

// Scheduled runs that are due, by schedule id. Once sent, a run stays here until the
// controller has it: { start, before, tasks, sentAt, stopped, arrived }
const waiting = new Map();

async function getTasks() {
  const data = await controller("/tasks");
  if (!Array.isArray(data?.tasks)) throw new Error("controller sent no task list");

  // Stopping a task reads this list first, so a run that was stopped is never sent again
  for (const run of waiting.values()) {
    if (!run.sentAt || run.arrived) continue;
    run.arrived = includesRuns(data.tasks.filter((task) => !run.before.some((old) => old.id === task.id)), run.tasks);
  }
  return data.tasks;
}

const addTasks = (tasks) =>
  controller("/tasks/add", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tasks }),
  });

const deleteTask = (id) =>
  controller(`/tasks/delete?id=${id}`, { method: "DELETE" });

// Express 4 does not catch rejected async handlers
const guard = (handler) => (req, res, next) =>
  handler(req, res, next).catch(next);

// Runs fn forever, one at a time, and survives failures
async function loop(name, ms, fn) {
  for (;;) {
    try {
      await fn();
    } catch (err) {
      console.error(new Date().toISOString(), name, err.message, err.cause?.code ?? "");
    }
    await wait(ms);
  }
}

if (existsSync(savePath)) {
  console.log("Data file exists");
} else {
  console.log("Data file does not exist, creating...");

  const data = {
    schedules: {},
    history: [],
  };

  fs.writeFile(savePath, JSON.stringify(data), "utf8");
}

app.use(compression());
app.use(express.static(path.join(__dirname, "/public")));
app.use("/three", threeModules(path.join(__dirname, "node_modules/three")));

// A 3D model of the real house can sit next to the data. Its address changes when any of
// its files do, so browsers can keep it.
const housePath = path.resolve(path.dirname(savePath), "house");
app.use("/house/:version", express.static(housePath, { maxAge: "365d", immutable: true }));

async function houseAssets() {
  if (!existsSync(path.join(housePath, "house.js"))) return { house: "", geometry: "" };
  const files = (await fs.readdir(housePath, { recursive: true })).sort();
  const stats = await Promise.all(files.map((name) => fs.stat(path.join(housePath, name))));
  const version = createHash("sha256");
  files.forEach((name, i) => version.update(`${name} ${stats[i].mtimeMs} ${stats[i].size}\n`));
  const base = `/house/${version.digest("hex").slice(0, 12)}/`;
  // Some houses draw their own shapes. Others fetch a ready-made mesh.
  return { house: base + "house.js", geometry: files.includes("yard.gz") ? base + "yard.gz" : "" };
}

app.use(bodyParser.json());

app.set("view engine", "ejs");

// One page; these paths only decide what it opens on
app.get(["/", "/quick-task", "/schedules", "/history", "/create-schedule", "/edit-schedule"], guard(async (req, res) => {
  res.render("index", await houseAssets());
}));

// Where each zone's sprinkler is in the yard, for the zones that were moved
app.get("/api/yard", guard(async (req, res) => {
  res.json((await readData()).yard ?? {});
}));

app.put("/api/yard", guard(async (req, res) => {
  const { zone, x, z } = req.body;
  if (!(Number.isInteger(zone) && zone >= 1 && zone <= 8 && Number.isFinite(x) && Number.isFinite(z))) {
    return res.status(400).json({ error: "needs a zone from 1 to 8, x and z" });
  }

  res.json(await updateData((data) => {
    data.yard = { ...data.yard, [zone]: [x, z] };
    return data.yard;
  }));
}));

app.get("/api/schedules", guard(async (req, res) => {
  res.json((await readData()).schedules);
}));

app.post("/api/schedules/create", guard(async (req, res) => {
  const newSchedule = {
    name: req.body.name,
    days: req.body.days,
    startTime: req.body.startTime,
    lastRun: null,
    enabled: true,
    tasks: req.body.tasks,
  };

  await updateData((data) => {
    data.schedules[uuid4()] = newSchedule;
  });

  res.json(newSchedule);
}));

// Only changes the fields that are sent, so two people's changes do not undo each other
app.put("/api/schedules/update", guard(async (req, res) => {
  const schedule = await updateData((data) => {
    if (!Object.hasOwn(data.schedules, req.body.id)) return null;
    const found = data.schedules[req.body.id];
    for (const field of ["name", "days", "startTime", "tasks", "enabled"]) {
      if (field in req.body) found[field] = req.body[field];
    }
    return found;
  });

  if (schedule) res.json(schedule);
  else res.status(404).json({ error: "schedule not found" });
}));

app.delete("/api/schedules/delete", guard(async (req, res) => {
  await updateData((data) => {
    delete data.schedules[req.body.id];
  });

  res.json({ success: true });
}));

app.get("/api/history", guard(async (req, res) => {
  const limit = req.query.limit || 50;
  const history = (await readData()).history.slice(0, limit);

  res.json(history);
}));

app.post("/api/history/create", guard(async (req, res) => {
  const { zones, event, reason } = req.body;

  // Stop on the controller clears everything it has. A run that may have been part of that
  // is never sent again. "Completed" says nothing about later runs, so it is ignored.
  if (event === "Stopped" && reason === "Manual") {
    for (const run of waiting.values()) run.stopped = Boolean(run.sentAt);
  }

  const newHistory = await logHistory(zones, event, reason);

  res.json(newHistory);
}));

app.get("/api/tasks", guard(async (req, res) => {
  res.json({ tasks: await getTasks() });
}));

app.post("/api/tasks/create", guard(async (req, res) => {
  console.log(req.body);

  const data = await addTasks([
    { zones: req.body.zones, runTime: req.body.runTime },
  ]);

  await logHistory(req.body.zones, "Started", "Remote");

  res.json(data);
}));

app.delete("/api/tasks/delete", guard(async (req, res) => {
  const task = (await getTasks()).find((t) => t.id === req.body.id);
  const data2 = await deleteTask(req.body.id);

  if (task) await logHistory(task.zones, "Stopped", "Remote");

  res.json(data2);
}));

let activeZones = [];

loop("poll", 10000, async () => {
  const tasks = await getTasks();
  activeZones = [...new Set(tasks.flatMap((task) => task.zones))];
});

app.get("/api/zones", guard(async (req, res) => {
  res.json(activeZones);
}));

app.post("/api/zones", guard(async (req, res) => {
  // Body will include 1 zone and on/off
  // If off, get all tasks on the microcontroller and remove the zone from each task, if there is a task with only 1 zone, delete it
  // If a task is already running, readd the task with only the time remaining
  // If on, add a task with the zone and 15 minutes

  const zone = req.body.zone;
  const on = req.body.on;

  console.log(req.body);

  const tasks = await getTasks();

  if (on) {
    await addTasks([{ zones: [zone], runTime: 15 }]);

    console.log(await logHistory([zone], "Started", "Home Assistant"));
  } else {
    // Delete all tasks
    for (const task of tasks.reverse()) {
      await deleteTask(task.id);
    }

    // Remove zone from all tasks
    for (const task of tasks.reverse()) {
      const zones = task.zones.filter((z) => z !== zone);

      if (zones.length > 0) {
        let newRunTime;
        // Calculate new run time
        if (task.startTime != 0) {
          newRunTime = Math.ceil(
            task.runTime - (Date.now() / 1000 - task.startTime) / 60
          );
        } else {
          newRunTime = task.runTime;
        }

        // Zero or negative would wrap to weeks on the controller
        if (newRunTime > 0) await addTasks([{ zones, runTime: newRunTime }]);
      }
    }

    console.log(await logHistory([zone], "Stopped", "Home Assistant"));
  }

  res.json({ success: true });
}));

// How late a schedule may still start, for when the controller is slow or offline
const LATE_LIMIT = 10 * 60 * 1000;

let checkedUntil = Date.now() - 60000;

loop("schedules", 5000, async () => {
  const now = Date.now();
  const { schedules } = await readData();

  const since = checkFrom(checkedUntil, now, LATE_LIMIT);
  for (const [id, schedule] of Object.entries(schedules)) {
    const start = dueStart(schedule, since, now);
    if (start) waiting.set(id, { start });
  }
  checkedUntil = now;

  for (const [id, run] of waiting) {
    const { start } = run;
    // Still on, for this day and time. Turning it off, deleting or moving it cancels the run.
    const planned = (schedule) => dueStart(schedule && { ...schedule, lastRun: 0 }, start - 1, start) === start;
    const drop = (why) => {
      console.log(`Not running schedule ${id} due ${new Date(start).toISOString()}: ${why}`);
      waiting.delete(id);
    };

    // Throws if the controller is unreachable, so the next pass tries again
    const current = await getTasks();

    if (!run.arrived) {
      if (Date.now() - start > LATE_LIMIT) {
        drop("too late");
        continue;
      }

      // Claim it before sending, so a crash can never water twice
      const tasks = await updateData((data) => {
        const schedule = data.schedules[id];
        if (!planned(schedule)) return null;
        if (!run.sentAt && (schedule.lastRun ?? 0) * 1000 >= start) return null;
        schedule.lastRun = Math.floor(Date.now() / 1000);
        return schedule.tasks;
      });
      if (!tasks) {
        drop("changed, turned off or already run");
        continue;
      }
      if (run.stopped) {
        drop("stopped on the controller");
        continue;
      }
      if (run.sentAt && Date.now() - run.sentAt >= (run.tasks[0]?.runTime ?? 0) * 60000) {
        drop("sent, but may have finished unseen");
        continue;
      }

      // Always the steps as they are saved now, even when sending again
      run.before = current;
      run.tasks = tasks;
      run.sentAt = Date.now();
      try {
        await addTasks(run.tasks);
      } catch (err) {
        // The next pass checks whether it arrived anyway, and sends it again if not
        console.error(new Date().toISOString(), "No reply to schedule", id, err.message);
        continue;
      }
    }

    waiting.delete(id);
    let timestamp = Math.floor(run.sentAt / 1000);

    for (const task of run.tasks) {
      console.log(
        await logHistory(task.zones, "Started", "Schedule", timestamp)
      );
      timestamp += task.runTime * 60;
    }
  }
});

app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(502).json({ error: err.message });
});

const server = app.listen(port, () => {
  console.log(`Sprinkler Webserver listening on port ${port}`);
});

// Home Assistant polls every 5 s, the same as Node's default idle limit
server.keepAliveTimeout = 65000;
