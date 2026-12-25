import fs from "fs/promises";
import { savePath } from "./constants.js";

export const readData = async () => JSON.parse(await fs.readFile(savePath, "utf8"));

let lastUpdate = Promise.resolve();

// Every change goes through here, one at a time and always from the newest copy,
// so overlapping saves cannot break the file or undo each other
export function updateData(change) {
  const update = lastUpdate.then(async () => {
    const data = await readData();
    const result = change(data);

    // Write then rename, so a crash mid-write cannot leave a broken file
    await fs.writeFile(savePath + ".tmp", JSON.stringify(data), "utf8");
    await fs.rename(savePath + ".tmp", savePath);

    return result;
  });
  lastUpdate = update.catch(() => {});
  return update;
}

export function logHistory(zones, event, reason, timestamp = undefined) {
  const newHistory = {
    timestamp: timestamp ?? Math.floor(Date.now() / 1000),
    zones,
    event,
    reason,
  };

  return updateData((data) => {
    // Newest first, even when a start is only confirmed after its stop
    data.history = [newHistory, ...data.history.slice(0, 249)].sort((a, b) => b.timestamp - a.timestamp);
    return newHistory;
  });
}

const zoneKey = (zones) => String([...(zones ?? [])].sort((a, b) => a - b));

export const sameZones = (a, b) => zoneKey(a) === zoneKey(b);

// Whether every wanted run is among the tasks, counting repeats
export function includesRuns(tasks, wanted) {
  const key = ({ zones, runTime }) => `${zoneKey(zones)}:${runTime}`;
  const left = tasks.map(key);

  return wanted.every((run) => {
    const at = left.indexOf(key(run));
    if (at >= 0) left.splice(at, 1);
    return at >= 0;
  });
}
