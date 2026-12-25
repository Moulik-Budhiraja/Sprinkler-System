import {
  day,
  groupByDay,
  lastRuns,
  leftText,
  lower,
  midSentence,
  nextRun,
  remaining,
  repeat,
  splitTasks,
  startClock,
  stepsText,
  zoneName,
} from "./format.js";

const ZONES = [1, 2, 3, 4, 5, 6, 7, 8];
const HISTORY_STEP = 40;

const $ = (id) => document.getElementById(id);

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  if (tag === "button") node.type = "button";
  return node;
}

async function api(method, path, body) {
  const response = await fetch(`/api/${path}`, {
    method,
    headers: body && { "Content-Type": "application/json" },
    body: body && JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${path} replied ${response.status}`);
  return response.json();
}

function showError(id, message) {
  $(id).textContent = message ?? "";
  $(id).hidden = !message;
}

/* ------------------------------------------------------------------ state */

// The last known data shows straight away. Storage may be blocked or full, so it is optional.
function recall() {
  try {
    return JSON.parse(localStorage.getItem("sprinklers"));
  } catch {
    return null;
  }
}

function remember() {
  try {
    localStorage.setItem("sprinklers", JSON.stringify({ schedules: state.schedules, history: state.history }));
  } catch {
    // Nothing is lost, the next visit just loads from the server first
  }
}

const saved = recall();

const state = {
  link: "connecting", // connecting, online or offline
  tasks: [],
  schedules: saved?.schedules ?? null,
  schedulesFresh: false, // a remembered copy can be shown, but not changed
  history: saved?.history ?? [],
  historyShown: 6,
  selected: new Set(),
  minutes: 15,
  busy: false,
};

/* ----------------------------------------------------------------- zones */

const tiles = new Map(
  ZONES.map((zone) => {
    const tile = el("button", "zone");
    const water = el("span", "zone__water");
    const label = el("span", "zone__state");
    tile.append(water, el("span", "zone__number", zone), label);
    tile.addEventListener("click", () => {
      if (!state.selected.delete(zone)) state.selected.add(zone);
      showError("runError");
      renderControl();
    });
    $("zones").append(tile);
    return [zone, { tile, water, label }];
  })
);

function renderControl() {
  const now = new Date();
  const online = state.link === "online";
  const { running, queued } = splitTasks(state.tasks);
  const onZones = [...new Set(running.flatMap((task) => task.zones))];
  const minutesLeft = Math.max(0, ...running.map((task) => remaining(task, now).minutes));

  let headline = "Everything is off";
  let detail = state.schedules ? nextRun(state.schedules, now) : "\u00a0";
  if (state.link === "connecting") headline = "Connecting";
  else if (!online) {
    headline = "Can\u2019t reach the sprinklers";
    detail = "Trying again";
  } else if (onZones.length) {
    headline = `${zoneName(onZones)} ${onZones.length === 1 ? "is" : "are"} on`;
    detail = leftText(minutesLeft);
  } else if (queued.length) {
    headline = `Starting ${lower(zoneName(queued[0].zones))}`;
    detail = `${queued[0].runTime} min`;
  }
  setText($("headline"), headline);
  setText($("detail"), detail);
  document.title = online && onZones.length ? `${zoneName(onZones)}, ${lower(detail)}` : "Sprinklers";

  $("stop").hidden = !running.length;
  $("stop").disabled = state.busy;
  // Stopping lets the next run begin, so say exactly what stops
  $("stopLabel").textContent = queued.length && onZones.length === 1 ? `Stop zone ${onZones[0]}` : "Stop";

  const runs = lastRuns(state.history, +now);
  for (const [zone, { tile, water, label }] of tiles) {
    const task = running.find((t) => t.zones.includes(zone));
    const place = queued.findIndex((t) => t.zones.includes(zone));
    const left = task && remaining(task, now);
    const text = task
      ? leftText(left.minutes)
      : place >= 0
        ? place === 0 ? "Next" : "Queued"
        : runs[zone]
          ? `Ran ${midSentence(day(new Date(runs[zone] * 1000), now))}`
          : "No recent run";
    tile.classList.toggle("zone--on", Boolean(task));
    tile.classList.toggle("zone--queued", !task && place >= 0);
    tile.disabled = !online;
    tile.setAttribute("aria-pressed", state.selected.has(zone));
    tile.setAttribute("aria-label", `Zone ${zone}, ${text}`);
    water.style.setProperty("--level", left ? left.fraction : 0);
    setText(label, text);
  }

  for (const button of $("durations").querySelectorAll("[data-minutes]")) {
    button.setAttribute("aria-pressed", $("otherMinutes").hidden && state.minutes === Number(button.dataset.minutes));
  }

  const picked = [...state.selected];
  $("start").disabled = !online || !picked.length || !state.minutes || state.busy;
  $("start").textContent = !picked.length
    ? "Pick a zone"
    : !state.minutes
      ? "Enter minutes"
      : picked.length > 3
        ? `Start ${picked.length} zones`
        : `Start ${lower(zoneName(picked))}`;

  $("next").hidden = !queued.length;
  renderQueue(queued);
}

// Rows are only rebuilt when the queue changes, so Remove keeps keyboard focus
let queueShown = "";
function renderQueue(queued) {
  const key = JSON.stringify(queued);
  if (key !== queueShown) {
    queueShown = key;
    $("queue").replaceChildren(
      ...queued.map((task) => {
        const row = el("li");
        const remove = el("button", "link", "Remove");
        remove.setAttribute("aria-label", `Remove ${lower(zoneName(task.zones))}`);
        remove.addEventListener("click", () => removeTasks([task]));
        row.append(el("span", "queue__zone", zoneName(task.zones)), el("span", "muted", `${task.runTime} min`), remove);
        return row;
      })
    );
  }
  for (const button of $("queue").querySelectorAll("button")) button.disabled = state.busy;
}

// Unchanged text stays put, so screen readers only announce real changes
function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

$("durations").addEventListener("click", ({ target }) => {
  const other = target.id === "other";
  if (!other && !target.dataset.minutes) return;
  $("other").hidden = other;
  $("otherMinutes").hidden = !other;
  if (other) {
    $("otherMinutes").value = state.minutes || "";
    $("otherMinutes").focus();
    $("otherMinutes").select();
  } else {
    state.minutes = Number(target.dataset.minutes);
  }
  renderControl();
});

const minutesIn = (input) => (input.validity.valid && input.value ? input.valueAsNumber : 0);

$("otherMinutes").addEventListener("input", ({ target }) => {
  state.minutes = minutesIn(target);
  renderControl();
});
$("otherMinutes").addEventListener("keydown", ({ key }) => {
  if (key === "Enter") $("start").click();
});

// Runs one change at a time. A lost reply may still have worked, so always look again.
async function change(work, failure) {
  if (state.busy) return;
  state.busy = true;
  showError("runError");
  renderControl();
  try {
    await work();
  } catch (error) {
    console.error(error);
    showError("runError", failure);
  }
  try {
    await Promise.all([refreshTasks(), refreshHistory()]);
  } finally {
    state.busy = false;
    renderControl();
  }
}

$("start").addEventListener("click", () =>
  change(async () => {
    const zones = [...state.selected].sort((a, b) => a - b);
    await api("POST", "tasks/create", { zones, runTime: state.minutes });
    state.selected.clear();
  }, "No reply from the sprinklers. Check what\u2019s on before starting again.")
);

const removeTasks = (tasks) =>
  change(async () => {
    for (const { id } of tasks) await api("DELETE", "tasks/delete", { id });
  }, "No reply from the sprinklers. Check what\u2019s on and try again.");

$("stop").addEventListener("click", () => removeTasks(splitTasks(state.tasks).running));

/* ------------------------------------------------------------- schedules */

function renderSchedules() {
  if (!state.schedules) return;
  const now = new Date();
  const list = Object.entries(state.schedules);
  const focused = document.activeElement?.dataset?.key;
  $("schedules").replaceChildren(
    ...list.map(([id, schedule]) => {
      const row = el("li", schedule.enabled ? "" : "is-off");
      const open = el("button", "schedule");
      open.dataset.key = `open-${id}`;
      open.append(
        el("span", "schedule__time", startClock(schedule.startTime)),
        el("span", "schedule__name", `${schedule.name || "Untitled"}, ${repeat(schedule.days)}`),
        el("span", "muted", stepsText(schedule.tasks)),
        el(
          "span",
          "muted",
          schedule.lastRun ? `Last ran ${midSentence(day(new Date(schedule.lastRun * 1000), now))}` : "Hasn\u2019t run yet"
        )
      );
      open.addEventListener("click", () => navigate(`/edit-schedule?id=${encodeURIComponent(id)}`));

      const toggle = el("button", "switch");
      toggle.dataset.key = `toggle-${id}`;
      toggle.setAttribute("role", "switch");
      toggle.setAttribute("aria-checked", schedule.enabled);
      toggle.setAttribute("aria-label", schedule.name || "Untitled");
      toggle.disabled = !state.schedulesFresh;
      toggle.addEventListener("click", () => setEnabled(id, !schedule.enabled));
      row.append(open, toggle);
      return row;
    })
  );
  if (!list.length) $("schedules").append(el("li", "muted", "None yet"));
  if (focused) document.querySelector(`[data-key="${CSS.escape(focused)}"]`)?.focus();
}

// Schedule changes go out one at a time, in the order they were made
let saving = 0;
let lastSave = Promise.resolve();
function save(method, path, body) {
  saving++;
  const result = lastSave.then(() => api(method, path, body)).finally(() => saving--);
  lastSave = result.catch(() => {});
  return result;
}

async function setEnabled(id, enabled) {
  const show = (value) => {
    state.schedules = { ...state.schedules, [id]: { ...state.schedules[id], enabled: value } };
    renderSchedules();
    renderControl();
  };
  showError("scheduleError");
  show(enabled);
  try {
    await save("PUT", "schedules/update", { id, enabled });
  } catch (error) {
    console.error(error);
    if (state.schedules[id]?.enabled === enabled) show(!enabled);
    showError("scheduleError", "That didn\u2019t save. Try again.");
  }
  refreshSchedules();
}

/* --------------------------------------------------------------- history */

function renderHistory() {
  const now = new Date();
  const groups = groupByDay(state.history.slice(0, state.historyShown), now);
  $("history").replaceChildren(
    ...groups.map(({ label, entries }) => {
      const group = el("div", "day");
      const rows = el("ul");
      for (const { time, text, source } of entries) {
        const row = el("li");
        row.append(el("span", "muted", time), el("span", "", text), el("span", "muted small", source));
        rows.append(row);
      }
      group.append(el("h3", "", label), rows);
      return group;
    })
  );
  if (!groups.length) $("history").append(el("p", "muted", "Nothing yet"));
  $("more").hidden = state.history.length <= state.historyShown;
}

$("more").addEventListener("click", () => {
  state.historyShown += HISTORY_STEP;
  renderHistory();
});

/* ---------------------------------------------------------------- editor */

let editing = null; // { id, steps }, a new object each time the editor opens

// A slow save may finish after the editor was closed or moved on to another schedule
async function finish(work, failure) {
  const session = editing;
  setSaving(true);
  try {
    await work();
    await refreshSchedules();
    if (editing === session) navigate("/");
  } catch (error) {
    console.error(error);
    if (editing === session) setSaving(false);
    showError(editing === session ? "editorError" : "scheduleError", failure);
  }
}

$("days").append(
  ...["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].map((name) => {
    const button = el("button", "", name[0]);
    button.setAttribute("aria-label", name);
    button.setAttribute("aria-pressed", "false");
    button.addEventListener("click", () => {
      button.setAttribute("aria-pressed", button.getAttribute("aria-pressed") !== "true");
      showError("editorError");
    });
    return button;
  })
);

function openEditor(id, schedule) {
  editing = {
    id,
    steps: schedule?.tasks.map((task) => ({ zones: new Set(task.zones), minutes: task.runTime })) ?? [
      { zones: new Set(), minutes: 15 },
    ],
  };
  $("editorTitle").textContent = id ? "Edit schedule" : "New schedule";
  $("name").value = schedule?.name ?? "";
  $("time").value = schedule?.startTime ?? "06:00";
  [...$("days").children].forEach((button, i) =>
    button.setAttribute("aria-pressed", schedule?.days.includes(i) ?? false)
  );
  $("delete").hidden = !id;
  disarmDelete();
  setSaving(false);
  showError("editorError");
  renderSteps();
  $("page").classList.add("page--editing");
  $("editor").hidden = false;
  $("side").hidden = true;
  if (matchMedia("(max-width: 1079px)").matches) scrollTo(0, 0);
  if (!id && matchMedia("(hover: hover)").matches) $("name").focus();
}

function closeEditor() {
  editing = null;
  $("page").classList.remove("page--editing");
  $("editor").hidden = true;
  $("side").hidden = false;
}

function renderSteps() {
  $("steps").replaceChildren(
    ...editing.steps.map((step, index) => {
      const row = el("li");
      const title = el("span", "step__title");
      const setTitle = () => {
        title.textContent = step.zones.size ? zoneName(step.zones) : "Pick zones";
      };
      setTitle();

      const minutes = el("input");
      Object.assign(minutes, { type: "number", inputMode: "numeric", min: 1, max: 999, step: 1, value: step.minutes || "" });
      minutes.setAttribute("aria-label", "Minutes");
      minutes.addEventListener("input", () => {
        step.minutes = minutesIn(minutes);
        showError("editorError");
      });

      const head = el("div", "step__head");
      head.append(title, minutes, el("span", "muted", "min"));
      if (editing.steps.length > 1) {
        const remove = el("button", "step__remove");
        remove.setAttribute("aria-label", `Remove step ${index + 1}`);
        remove.addEventListener("click", () => {
          editing.steps.splice(index, 1);
          renderSteps();
        });
        head.append(remove);
      }

      const zones = el("div", "step__zones");
      for (const zone of ZONES) {
        const button = el("button", "", zone);
        button.setAttribute("aria-label", `Zone ${zone}`);
        button.setAttribute("aria-pressed", step.zones.has(zone));
        button.addEventListener("click", () => {
          if (!step.zones.delete(zone)) step.zones.add(zone);
          button.setAttribute("aria-pressed", step.zones.has(zone));
          setTitle();
          showError("editorError");
        });
        zones.append(button);
      }
      row.append(head, zones);
      return row;
    })
  );
}

$("addStep").addEventListener("click", () => {
  editing.steps.push({ zones: new Set(), minutes: 15 });
  renderSteps();
});

function setSaving(saving) {
  $("save").disabled = $("delete").disabled = saving;
  $("save").textContent = saving ? "Saving" : "Save";
}

$("editor").addEventListener("submit", (event) => {
  event.preventDefault();
  const { id, steps } = editing;
  const name = $("name").value.trim();
  const startTime = $("time").value;
  const days = [...$("days").children].flatMap((b, i) => (b.getAttribute("aria-pressed") === "true" ? [i] : []));

  const problem =
    (!name && "Add a name") ||
    (!startTime && "Add a start time") ||
    (!days.length && "Pick at least one day") ||
    (steps.some((step) => !step.zones.size) && "Pick zones for every step") ||
    (steps.some((step) => !step.minutes) && "Set the minutes for every step");
  showError("editorError", problem || undefined);
  if (problem) return;

  const tasks = steps.map((step) => ({ zones: [...step.zones].sort((a, b) => a - b), runTime: step.minutes }));
  finish(
    () =>
      id
        ? save("PUT", "schedules/update", { id, name, days, startTime, tasks })
        : save("POST", "schedules/create", { name, days, startTime, tasks }),
    `${name} didn\u2019t save. Try again.`
  );
});

let deleteTimer;
function disarmDelete() {
  clearTimeout(deleteTimer);
  delete $("delete").dataset.armed;
  $("delete").textContent = "Delete";
}

$("delete").addEventListener("click", () => {
  if (!$("delete").dataset.armed) {
    $("delete").dataset.armed = "true";
    $("delete").textContent = "Delete for good?";
    deleteTimer = setTimeout(disarmDelete, 5000);
    return;
  }
  disarmDelete();
  const { id } = editing;
  const name = state.schedules[id]?.name || "Untitled";
  finish(() => save("DELETE", "schedules/delete", { id }), `${name} didn\u2019t delete. Try again.`);
});

$("newSchedule").addEventListener("click", () => navigate("/create-schedule"));
$("cancel").addEventListener("click", () => navigate("/"));

/* ------------------------------------------------------------ navigation */

function navigate(url) {
  history.pushState(null, "", url);
  route();
}

function route() {
  if (location.pathname === "/create-schedule") return openEditor(null, null);
  if (location.pathname === "/edit-schedule") {
    const id = new URLSearchParams(location.search).get("id");
    if (state.schedulesFresh && Object.hasOwn(state.schedules, id)) return openEditor(id, state.schedules[id]);
  }
  closeEditor();
}

addEventListener("popstate", route);

/* ------------------------------------------------------------- refreshing */

// Only the newest request counts, so a slow old reply can't undo a change
function latest(load, apply) {
  let newest = 0;
  return async () => {
    const mine = ++newest;
    let result, failed;
    try {
      result = await load();
    } catch (error) {
      console.error(error);
      failed = true;
    }
    if (mine === newest) apply(result, failed);
  };
}

const refreshTasks = latest(
  () => api("GET", "tasks"),
  (data, failed) => {
    state.link = failed ? "offline" : "online";
    state.tasks = data?.tasks ?? [];
    renderControl();
  }
);

const refreshSchedules = latest(
  () => api("GET", "schedules"),
  (data, failed) => {
    if (failed || saving) return; // a change on its way is newer, and refreshes when done
    state.schedules = data;
    state.schedulesFresh = true;
    remember();
    renderSchedules();
    renderControl();
  }
);

const refreshHistory = latest(
  () => api("GET", "history?limit=250"),
  (data, failed) => {
    if (failed) return;
    state.history = data;
    remember();
    renderHistory();
    renderControl();
  }
);

const refresh = () => Promise.all([refreshTasks(), refreshSchedules(), refreshHistory()]);

async function poll() {
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, 10000));
    if (!document.hidden && !state.busy) await refresh().catch(console.error);
  }
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refresh();
});

renderControl();
renderSchedules();
renderHistory();
route();
// A link straight to a schedule may have to wait for it to load
refreshSchedules().then(() => editing || route());
refreshTasks();
refreshHistory();
setInterval(renderControl, 1000);
poll();
