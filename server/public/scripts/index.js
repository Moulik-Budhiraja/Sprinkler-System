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
import { placePins } from "./yard/pins.js";
import { isNight, sceneHour } from "./yard/sun.js";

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
  confirmedSchedules: null, // a remembered copy can be shown, but not changed
  history: saved?.history ?? [],
  historyShown: 20,
  selected: new Set(),
  minutes: 15,
  busy: false,
  arranging: false,
};

const narrow = matchMedia("(max-width: 559px), (max-width: 719px) and (orientation: portrait)");
let yard = null; // the 3D scene, once it has loaded

/* ----------------------------------------------------------------- zones */

const stems = new Map(ZONES.map((zone) => [zone, $("stems").appendChild(el("span", "stem"))]));
const pins = new Map(
  ZONES.map((zone) => {
    const pin = el("button", "zone");
    const label = el("span", "zone__state");
    pin.append(el("span", "zone__number", zone), label);
    pin.addEventListener("click", () => pick(zone));
    $("zones").append(pin);
    return [zone, pin];
  })
);

// A zone that has no place in the yard waters nothing. Arrange can give it one.
const inUse = (zone) => !yard || yard.placed(zone);

// While a schedule is open, the yard picks zones for the step being edited
function pick(zone) {
  if (state.arranging) return;
  if (editing) return pickForStep(zone);
  if (state.link !== "online") return;
  if (!state.selected.delete(zone)) state.selected.add(zone);
  showError("runError");
  renderControl();
}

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
  if (state.arranging) {
    headline = "Arrange sprinklers";
    detail = "Drag each number to where it sprays";
  } else if (editing && !running.length && $("time").value) {
    detail = `Your yard at ${startClock($("time").value)}`;
  }
  setText($("headline"), headline);
  setText($("detail"), detail);
  const title = online && onZones.length ? `${zoneName(onZones)}, ${lower(leftText(minutesLeft))}` : "Sprinklers";
  if (document.title !== title) document.title = title;

  $("stop").hidden = !running.length || state.arranging;
  $("stop").disabled = state.busy;
  // Stopping lets the next run begin, so say exactly what stops
  setText($("stopLabel"), queued.length && onZones.length === 1 ? `Stop zone ${onZones[0]}` : "Stop");

  const runs = lastRuns(state.history, +now);
  const chosen = editing ? editing.steps[editing.active].zones : state.selected;
  const scene = {};
  for (const [zone, pin] of pins) {
    const task = running.find((t) => t.zones.includes(zone));
    const place = queued.findIndex((t) => t.zones.includes(zone));
    const picked = !state.arranging && chosen.has(zone);
    const left = task && remaining(task, now);
    const text = task
      ? leftText(left.minutes)
      : place >= 0
        ? place === 0 ? "Next" : "Queued"
        : runs[zone]
          ? `Ran ${midSentence(day(new Date(runs[zone] * 1000), now))}`
          : "No recent run";
    const busy = Boolean(task) || place >= 0;
    pin.hidden = !inUse(zone) && !busy && !chosen.has(zone) && !state.arranging;
    pin.classList.toggle("zone--on", Boolean(task));
    pin.classList.toggle("zone--queued", !task && place >= 0);
    // The last run only matters for the one zone being looked at
    pin.classList.toggle("zone--open", !state.arranging && (busy || (picked && chosen.size === 1 && !editing)));
    pin.disabled = !online && !editing && !state.arranging;
    pin.setAttribute("aria-pressed", picked);
    pin.setAttribute("aria-label", `Zone ${zone}, ${text}`);
    setText(pin.lastChild, task && left.minutes ? `${left.minutes} min` : text);
    stems.get(zone).classList.toggle("stem--blue", Boolean(task) || picked);
    scene[zone] = { running: Boolean(task), waiting: !task && place >= 0, picked };
  }

  for (const button of $("durations").querySelectorAll("[data-minutes]")) {
    button.setAttribute("aria-pressed", $("otherMinutes").hidden && state.minutes === Number(button.dataset.minutes));
  }

  const picked = [...state.selected];
  $("dock").hidden = !picked.length || Boolean(editing) || state.arranging;
  $("page").classList.toggle("page--picking", !$("dock").hidden);
  $("start").disabled = !online || !picked.length || !state.minutes || state.busy;
  const start = !picked.length
    ? "Pick a zone"
    : !state.minutes
      ? "Enter minutes"
      : picked.length > 3
        ? `Start ${picked.length} zones`
        : `Start ${lower(zoneName(picked))}`;
  setText($("start"), start);

  $("queue").hidden = !queued.length || state.arranging;
  renderQueue(queued);
  // Measure the space for pins after all the controls are in place.
  showYard(scene, now);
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
        row.append(el("span", "", `${zoneName(task.zones)} next, ${task.runTime} min`), remove);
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

/* ------------------------------------------------------------------- yard */

// The yard is shown at the time of day it is now, or when the open schedule starts
function shownTime(now) {
  const [hours, minutes] = (editing && $("time").value ? $("time").value : "").split(":").map(Number);
  if (!Number.isInteger(minutes)) return now;
  return new Date(now.getFullYear(), now.getMonth(), now.getDate(), hours, minutes);
}

let sceneShown = "";
let known = false; // whether the first list of tasks has arrived
function showYard(scene, now) {
  const hour = sceneHour(shownTime(now), yard?.place);
  document.body.classList.toggle("night", isNight(hour));
  if (!yard) return;
  findWalls();
  if (panel === "schedules" || panel === "editor") yard.place.prepareDaylight?.();
  yard.setHour(hour);
  yard.setView(state.arranging ? "plan" : panel ? "whole" : "follow");
  const key = JSON.stringify(scene);
  if (key !== sceneShown) yard.show(scene, !known);
  sceneShown = key;
  if (state.link !== "connecting") known = true;
}

// The part of the screen that no control covers
function freeSpace() {
  const { clientWidth: width, clientHeight: height } = $("yard");
  if (narrow.matches) {
    const sheet = panel ? $("panel").offsetHeight : 0;
    return { top: sheet ? 92 : 128, right: 10, bottom: sheet ? sheet + 8 : 164, left: 10, width, height };
  }
  const short = height <= 480; // a phone on its side
  return {
    top: short ? 64 : 104,
    right: panel ? $("panel").offsetWidth + (short ? 24 : 48) : 40,
    bottom: short ? (panel ? 16 : 88) : 132,
    left: short ? 20 : 40,
    width,
    height,
  };
}

function fitYard() {
  if (!yard) return;
  const { top, right, bottom, left } = freeSpace();
  yard.setInset({ top, right, bottom, left });
}

const controls = ["detail", "stop", "queue", "runError"].map($);
let walls = [];
function findWalls() {
  // The controls stack up from the edges, so each one counts all the way to the top left
  walls = controls.flatMap((control) => {
    const { width, right, bottom } = control.getBoundingClientRect();
    return width ? { x: right / 2, y: bottom / 2, width: right, height: bottom } : [];
  });
}

async function startYard() {
  // Zones can always be picked, even if the yard is slow or can't be drawn here
  const plain = setTimeout(() => document.body.classList.add("no-yard"), 6000);
  try {
    const [{ openYard }, spots] = await Promise.all([
      import("./yard/scene.js"),
      api("GET", "yard").catch(() => ({})),
    ]);
    const scene = await openYard($("yard"), {
      house: document.body.dataset.house || undefined,
      spots,
      time: shownTime(new Date()),
    });
    const positionPins = () => {
      const { top, right, bottom, left, width, height } = freeSpace();
      placePins(scene, pins, stems, { top, left: left - 4, right: width - right + 4, bottom: height - bottom + 10 }, walls);
    };
    scene.onDraw(positionPins);
    // A countdown can get wider while the camera is still. Positioning pins only
    // transforms them, so it never changes the dimensions being observed here.
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(() => {
        findWalls();
        positionPins();
      });
      for (const node of [...pins.values(), $("headline"), ...controls]) observer.observe(node, { box: "border-box" });
      $("yard").addEventListener("webglcontextlost", () => observer.disconnect(), { once: true });
    }
    yard = scene;
    for (const zone of ZONES) savedSpots.set(zone, yard.placed(zone) ? yard.spot(zone) : null);
    clearTimeout(plain);
    document.body.classList.remove("no-yard");
    document.body.classList.add("has-yard");
    fitYard();
    if (editing) renderSteps();
    renderControl();
    yard.resize();
  } catch (error) {
    console.error(error);
    clearTimeout(plain);
    document.body.classList.add("no-yard");
  }
}

// Phones drop the drawing of pages left in the background
$("yard").addEventListener("webglcontextlost", () => {
  if (state.arranging) setArranging(false);
  yard = null;
  document.body.classList.remove("has-yard");
  document.body.classList.add("no-yard");
  renderControl();
});
$("yard").addEventListener("webglcontextrestored", () => editing || location.reload());

addEventListener("resize", () => {
  if (yard) findWalls();
  fitYard();
  yard?.resize();
});

// A tap on the grass picks the sprinkler there. A drag turns the view.
let pressed = null;
$("yard").addEventListener("pointerdown", ({ clientX, clientY }) => (pressed = { clientX, clientY }));
$("yard").addEventListener("click", ({ clientX, clientY }) => {
  if (!yard || !pressed || Math.hypot(clientX - pressed.clientX, clientY - pressed.clientY) > 6) return;
  const zone = yard.zoneAt(clientX, clientY);
  if (zone) pick(zone);
});

function setArranging(on) {
  state.arranging = on;
  state.selected.clear();
  showError("runError");
  $("arrange").textContent = on ? "Done" : "Arrange";
  $("page").classList.toggle("page--arranging", on);
  renderControl();
}
$("arrange").addEventListener("click", () => setArranging(!state.arranging));

const savedSpots = new Map(); // where the server has each zone, if it has a place
function saveSpot(zone) {
  const spot = yard.spot(zone);
  save("PUT", "yard", { zone, x: spot[0], z: spot[1] }).then(
    () => {
      savedSpots.set(zone, spot);
      showError("runError");
    },
    (error) => {
      console.error(error);
      // If it has moved again since, that newer place is still being saved
      if (yard?.spot(zone).join() === spot.join()) yard.moveSpot(zone, ...(savedSpots.get(zone) ?? []));
      renderControl();
      showError("runError", "That didn\u2019t save. Try again.");
    }
  );
}

for (const [zone, pin] of pins) {
  // Letting go after a drag counts as a click, even if arranging ended meanwhile
  let dragged = false;
  pin.addEventListener("click", (event) => dragged && event.detail && event.stopImmediatePropagation(), { capture: true });
  pin.addEventListener("pointerdown", (event) => {
    dragged = state.arranging;
    if (!state.arranging || !yard) return;
    event.preventDefault();
    pin.focus();
    pin.setPointerCapture(event.pointerId);
    const before = yard.spot(zone);
    const { foot } = yard.screenAt(zone);
    const box = $("yard").getBoundingClientRect();
    const offset = { x: foot.x + box.left - event.clientX, y: foot.y + box.top - event.clientY };
    const move = ({ clientX, clientY }) => {
      const point = yard?.groundAt(clientX + offset.x, clientY + offset.y);
      if (point) yard.moveSpot(zone, point.x, point.z);
    };
    const end = () => {
      pin.removeEventListener("pointermove", move);
      pin.removeEventListener("pointerup", end);
      pin.removeEventListener("pointercancel", end);
      if (yard && yard.spot(zone).join() !== before.join()) saveSpot(zone);
    };
    pin.addEventListener("pointermove", move);
    pin.addEventListener("pointerup", end);
    pin.addEventListener("pointercancel", end);
  });
  pin.addEventListener("keydown", (event) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!state.arranging || !yard || !step) return;
    event.preventDefault();
    const before = yard.spot(zone);
    yard.moveSpot(zone, before[0] + step[0] * 0.25, before[1] + step[1] * 0.25);
    saveSpot(zone);
  });
}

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
      toggle.disabled = !state.confirmedSchedules;
      toggle.addEventListener("click", () => setEnabled(id, !schedule.enabled));
      row.append(open, toggle);
      return row;
    })
  );
  if (!list.length) $("schedules").append(el("li", "muted", "Nothing scheduled"));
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

let editing = null; // { id, steps, active }, a new object each time the editor opens

// A slow save may finish after the editor was closed or moved on to another schedule
async function finish(work, failure) {
  const session = editing;
  setSaving(true);
  try {
    await work();
    await refreshSchedules();
    if (editing === session) navigate("/schedules");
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
    active: 0,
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
  showPanel("editor");
  if (!id && matchMedia("(hover: hover)").matches) $("name").focus();
}

let panel = null; // editor, schedules, history or nothing
function showPanel(name) {
  if (name && state.arranging) setArranging(false);
  if (name !== "editor") editing = null;
  panel = name;
  for (const [id, own] of [["editor", "editor"], ["schedulesPanel", "schedules"], ["historyPanel", "history"]]) {
    $(id).hidden = own !== name;
  }
  $("panel").hidden = !name;
  $("panel").scrollTop = 0;
  $("page").classList.toggle("page--panel", Boolean(name));
  $("openSchedules").setAttribute("aria-expanded", name === "schedules" || name === "editor");
  $("openHistory").setAttribute("aria-expanded", name === "history");
  fitYard();
  renderControl();
}

function pickForStep(zone) {
  const { zones } = editing.steps[editing.active];
  if (!zones.delete(zone)) zones.add(zone);
  showError("editorError");
  renderSteps();
}

function setActive(index) {
  if (editing.active === index) return;
  editing.active = index;
  [...$("steps").children].forEach((row, i) => row.classList.toggle("is-active", i === index));
  renderControl();
}

function renderSteps() {
  editing.active = Math.min(editing.active, editing.steps.length - 1);
  const focused = document.activeElement?.dataset?.key;
  $("steps").classList.toggle("steps--many", editing.steps.length > 1);
  $("steps").replaceChildren(
    ...editing.steps.map((step, index) => {
      const row = el("li", index === editing.active ? "is-active" : "");
      row.addEventListener("pointerdown", () => setActive(index));
      row.addEventListener("focusin", () => setActive(index));
      const title = el("span", "step__title");
      title.textContent = step.zones.size ? zoneName(step.zones) : "Pick zones";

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
      const choices = ZONES.filter((zone) => inUse(zone) || step.zones.has(zone));
      zones.style.setProperty("--count", choices.length);
      for (const zone of choices) {
        const button = el("button", "", zone);
        button.setAttribute("aria-label", `Zone ${zone}`);
        button.setAttribute("aria-pressed", step.zones.has(zone));
        button.addEventListener("click", () => {
          editing.active = index;
          pickForStep(zone);
        });
        button.dataset.key = `step-${index}-${zone}`;
        zones.append(button);
      }
      row.append(head, zones);
      return row;
    })
  );
  if (focused) $("steps").querySelector(`[data-key="${CSS.escape(focused)}"]`)?.focus();
  renderControl();
}

$("addStep").addEventListener("click", () => {
  editing.active = editing.steps.push({ zones: new Set(), minutes: 15 }) - 1;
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

$("time").addEventListener("input", renderControl);
$("newSchedule").addEventListener("click", () => navigate("/create-schedule"));
$("cancel").addEventListener("click", () => navigate("/schedules"));
$("openSchedules").addEventListener("click", () => navigate(panel === "schedules" ? "/" : "/schedules"));
$("openHistory").addEventListener("click", () => navigate(panel === "history" ? "/" : "/history"));
for (const button of document.querySelectorAll(".close")) button.addEventListener("click", () => navigate("/"));
addEventListener("keydown", ({ key }) => {
  if (key !== "Escape") return;
  if (state.arranging) setArranging(false);
  else if (panel) navigate(panel === "editor" ? "/schedules" : "/");
});

/* ------------------------------------------------------------ navigation */

function navigate(url) {
  history.pushState(null, "", url);
  route();
}

function route() {
  if (location.pathname === "/create-schedule") return openEditor(null, null);
  if (location.pathname === "/edit-schedule") {
    const id = new URLSearchParams(location.search).get("id");
    if (state.confirmedSchedules && Object.hasOwn(state.schedules, id)) return openEditor(id, state.schedules[id]);
  }
  if (["/schedules", "/edit-schedule"].includes(location.pathname)) return showPanel("schedules");
  showPanel(location.pathname === "/history" ? "history" : null);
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

// An unchanged poll should leave the controls, lists and local storage alone.
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const refreshTasks = latest(
  () => api("GET", "tasks"),
  (data, failed) => {
    const link = failed ? "offline" : "online";
    const tasks = data?.tasks ?? [];
    if (state.link === link && same(state.tasks, tasks)) return;
    state.link = link;
    state.tasks = tasks;
    renderControl();
  }
);

const refreshSchedules = latest(
  () => api("GET", "schedules"),
  (data, failed) => {
    if (failed || saving) return; // a change on its way is newer, and refreshes when done
    // Always confirm the initial cache and any optimistic toggle, even if the values match.
    if (state.schedules === state.confirmedSchedules && same(state.schedules, data)) return;
    state.schedules = state.confirmedSchedules = data;
    remember();
    renderSchedules();
    renderControl();
  }
);

const refreshHistory = latest(
  () => api("GET", "history?limit=250"),
  (data, failed) => {
    if (failed || same(state.history, data)) return;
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

// The sun and schedule change on the minute. A run can start at any second.
let lastTick = Date.now();
const localDay = (date) => date.toDateString() + date.getTimezoneOffset();
let shownDay = localDay(new Date(lastTick));
function tick() {
  const now = Date.now();
  const today = localDay(new Date(now));
  const dayChanged = today !== shownDay;
  const historyChanged =
    dayChanged || state.history.some(({ timestamp }) => (timestamp * 1000 > now) !== (timestamp * 1000 > lastTick));
  if (dayChanged) renderSchedules();
  if (historyChanged) renderHistory();
  if (
    historyChanged ||
    Math.floor(now / 60000) !== Math.floor(lastTick / 60000) ||
    state.tasks.some((task) => task.startTime && remaining(task, now).minutes !== remaining(task, lastTick).minutes)
  ) renderControl();
  shownDay = today;
  lastTick = now;
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    tick();
    refresh();
  }
});

renderSchedules();
renderHistory();
route();
startYard();
// A link straight to a schedule may have to wait for it to load
refreshSchedules().then(() => editing || route());
refreshTasks();
refreshHistory();
setInterval(tick, 1000);
poll();
