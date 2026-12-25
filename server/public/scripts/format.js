// Turns stored data into the words and numbers on the page. No DOM in here.

const DAY = 24 * 60 * 60 * 1000;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const midnight = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
const daysBetween = (from, to) => Math.round((midnight(to) - midnight(from)) / DAY);

export function zoneName(zones) {
  const sorted = [...zones].sort((a, b) => a - b);
  return `${sorted.length === 1 ? "Zone" : "Zones"} ${sorted.join(", ")}`;
}

export const lower = (text) => text[0].toLowerCase() + text.slice(1);

export function clock(date) {
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${date.getHours() % 12 || 12}:${minutes} ${date.getHours() < 12 ? "AM" : "PM"}`;
}

export function startClock(hhmm) {
  const [hours, minutes] = (hhmm || "").split(":").map(Number);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return "No time";
  return clock(new Date(2000, 0, 1, hours, minutes));
}

export function day(date, now) {
  const ago = daysBetween(date, now);
  if (ago === 0) return "Today";
  if (ago === 1) return "Yesterday";
  const options = { month: "short", day: "numeric" };
  if (date.getFullYear() !== now.getFullYear()) options.year = "numeric";
  return date.toLocaleDateString("en-US", options);
}

export const midSentence = (text) => (/^(Today|Yesterday)$/.test(text) ? lower(text) : text);

export function repeat(days) {
  const key = [...days].sort((a, b) => a - b).join("");
  if (key === "0123456") return "every day";
  if (key === "12345") return "weekdays";
  if (key === "06") return "weekends";
  if (key === "") return "no days";
  if (key.length === 1) return `${WEEKDAYS[key]}s`;
  return [...key].map((d) => WEEKDAYS[d].slice(0, 3)).join(", ");
}

export const stepsText = (steps) =>
  steps
    .map((step, i) => {
      const text = `${zoneName(step.zones)} for ${step.runTime} min`;
      return i ? lower(text) : text;
    })
    .join(", then ");

export function splitTasks(tasks) {
  const running = tasks.filter((task) => task.startTime);
  return { running, queued: tasks.filter((task) => !task.startTime) };
}

// The controller reports when a run began and how many minutes it lasts
export function remaining(task, now) {
  const total = task.runTime * 60000;
  const left = Math.min(total, Math.max(0, task.startTime * 1000 + total - now));
  return { minutes: Math.ceil(left / 60000), fraction: total ? left / total : 0 };
}

export const leftText = (minutes) => (minutes ? `${minutes} min left` : "Finishing");

export function lastRuns(history, now) {
  const runs = {};
  for (const { timestamp, zones, event } of history) {
    if (event !== "Started" || timestamp * 1000 > now) continue;
    for (const zone of zones) runs[zone] = Math.max(runs[zone] ?? 0, timestamp);
  }
  return runs;
}

// The soonest run of any schedule that is on, as a sentence
export function nextRun(schedules, now) {
  const list = Object.values(schedules);
  if (!list.length) return "No schedules";

  let soonest = null;
  for (const schedule of list) {
    const [hours, minutes] = (schedule.startTime || "").split(":").map(Number);
    if (!schedule.enabled || !Number.isInteger(hours) || !Number.isInteger(minutes)) continue;
    for (let ahead = 0; ahead <= 7; ahead++) {
      const at = new Date(now.getFullYear(), now.getMonth(), now.getDate() + ahead, hours, minutes);
      if (at <= now || !schedule.days.includes(at.getDay())) continue;
      if (!soonest || at < soonest.at) soonest = { at, ahead, name: schedule.name || "Untitled" };
      break;
    }
  }
  if (!soonest) return "All schedules are off";

  const { at, ahead, name } = soonest;
  const when = ahead === 0 ? "today" : ahead === 1 ? "tomorrow" : ahead === 7 ? `next ${WEEKDAYS[at.getDay()]}` : WEEKDAYS[at.getDay()];
  return `${name} runs ${when} at ${clock(at)}`;
}

export function groupByDay(history, now) {
  const groups = [];
  for (const entry of history) {
    const date = new Date(entry.timestamp * 1000);
    const label = daysBetween(date, now) < 0 ? "Upcoming" : day(date, now);
    if (groups.at(-1)?.label !== label) groups.push({ label, entries: [] });
    groups.at(-1).entries.push({
      time: clock(date),
      text: `${zoneName(entry.zones)} ${date > now ? "queued" : entry.event.toLowerCase()}`,
      source: { Remote: "App", Manual: "Controller" }[entry.reason] ?? entry.reason,
    });
  }
  return groups;
}
