import fs from "fs/promises";
import { savePath } from "./constants.js";

// Write then rename, so a crash mid-write cannot leave a broken file
export async function saveData(data) {
  await fs.writeFile(savePath + ".tmp", JSON.stringify(data), "utf8");
  await fs.rename(savePath + ".tmp", savePath);
}

export async function logHistory(zones, event, reason, timestamp = undefined) {
  const data = await fs.readFile(savePath, "utf8");

  const newHistory = {
    timestamp: timestamp ?? Math.floor(Date.now() / 1000),
    zones,
    event,
    reason,
  };

  const newData = {
    ...JSON.parse(data),
    history: [newHistory, ...JSON.parse(data).history.slice(0, 249)],
  };

  // Write to file

  await saveData(newData);

  return newHistory;
}
