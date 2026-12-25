import express from "express";
import bodyParser from "body-parser";
import path from "path";
import { fileURLToPath } from "url";
import fs from "fs/promises";
import { existsSync } from "fs";
import { v4 as uuid4 } from "uuid";
import { logHistory, saveData } from "./helpers.js";
import { savePath } from "./constants.js";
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

async function getTasks() {
  const data = await controller("/tasks");
  if (!Array.isArray(data?.tasks)) throw new Error("controller sent no task list");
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

app.use(express.static(path.join(__dirname, "/public")));
app.use(bodyParser.json());

app.set("view engine", "ejs");

app.get("/", (req, res) => {
  res.render("index");
});

app.get("/quick-task", (req, res) => {
  res.render("quick-task");
});

app.get("/create-schedule", (req, res) => {
  res.render("create-schedule");
});

app.get("/edit-schedule", (req, res) => {
  res.render("edit-schedule");
});

app.get("/api/schedules", guard(async (req, res) => {
  const data = await fs.readFile(savePath, "utf8");
  res.json(JSON.parse(data).schedules);
}));

app.post("/api/schedules/create", guard(async (req, res) => {
  const data = await fs.readFile(savePath, "utf8");

  const newSchedule = {
    name: req.body.name,
    days: req.body.days,
    startTime: req.body.startTime,
    lastRun: null,
    enabled: true,
    tasks: req.body.tasks,
  };

  const newData = {
    ...JSON.parse(data),
    schedules: {
      ...JSON.parse(data).schedules,
      [uuid4()]: newSchedule,
    },
  };

  // Write to file

  await saveData(newData);

  res.json(newSchedule);
}));

app.put("/api/schedules/update", guard(async (req, res) => {
  const data = await fs.readFile(savePath, "utf8");

  const newData = {
    ...JSON.parse(data),
    schedules: {
      ...JSON.parse(data).schedules,
      [req.body.id]: {
        ...JSON.parse(data).schedules[req.body.id],
        name: req.body.name,
        days: req.body.days,
        startTime: req.body.startTime,
        tasks: req.body.tasks,
        enabled: req.body.enabled,
      },
    },
  };

  // Write to file

  await saveData(newData);

  res.json(newData.schedules[req.body.id]);
}));

app.delete("/api/schedules/delete", guard(async (req, res) => {
  const data = await fs.readFile(savePath, "utf8");

  const newData = JSON.parse(data);
  delete newData.schedules[req.body.id];

  // Write to file
  await saveData(newData);

  res.json({ success: true });
}));

app.get("/api/history", guard(async (req, res) => {
  const data = await fs.readFile(savePath, "utf8");

  const limit = req.query.limit || 50;
  const history = JSON.parse(data).history.slice(0, limit);

  res.json(history);
}));

app.post("/api/history/create", guard(async (req, res) => {
  const newHistory = await logHistory(
    req.body.zones,
    req.body.event,
    req.body.reason
  );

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

loop("schedules", 5000, async () => {
  // Check if any schedules need to run

  const data = JSON.parse(await fs.readFile(savePath, "utf8"));

  const schedules = data.schedules;

  for (const [id, schedule] of Object.entries(schedules)) {
    const now = new Date();
    const day = now.getDay();
    const hour = now.getHours();
    const minute = now.getMinutes();

    if (
      schedule.enabled &&
      schedule.days.includes(day) &&
      schedule.startTime ===
        `${hour.toString().padStart(2, "0")}:${minute
          .toString()
          .padStart(2, "0")}` &&
      schedule.lastRun + 60 < Math.floor(Date.now() / 1000)
    ) {
      console.log("Running schedule", schedule.name);

      // Throws if the controller is unreachable, so the next pass tries again
      const before = new Set((await getTasks()).map((task) => task.id));

      // Claim this run first, so a crash or lost reply can never water twice
      schedule.lastRun = Math.floor(Date.now() / 1000);
      await saveData(data);

      for (let attempt = 1; ; attempt++) {
        try {
          await addTasks(schedule.tasks);
          break;
        } catch (err) {
          // Reply lost: ask the controller whether the tasks arrived anyway
          if ((await getTasks()).some((task) => !before.has(task.id))) break;
          if (attempt >= 3) throw err;
        }
      }

      let timestamp = Math.floor(Date.now() / 1000);

      for (const task of schedule.tasks) {
        console.log(
          await logHistory(task.zones, "Started", "Schedule", timestamp)
        );
        timestamp += task.runTime * 60;
      }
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
