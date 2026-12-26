// The latest start of this schedule after `since` and up to `now` that has not run yet,
// or null. All times are in milliseconds.
export function dueStart(schedule, since, now) {
  if (!schedule?.enabled || !/^\d\d:\d\d$/.test(schedule.startTime)) return null;
  const [hours, minutes] = schedule.startTime.split(":").map(Number);

  // Yesterday counts too, for a check that runs past midnight
  for (const daysAgo of [0, 1]) {
    const start = new Date(now);
    start.setDate(start.getDate() - daysAgo);
    start.setHours(hours, minutes, 0, 0);

    const missed = start > since && start <= now && (schedule.lastRun ?? 0) * 1000 < start;
    if (missed && schedule.days.includes(start.getDay())) return +start;
  }
  return null;
}

// Where the next check should begin, so no minute is skipped. It always covers the current
// minute, for a schedule that was just made or turned on. If the clock moved back or jumped
// far ahead, this does not go looking for old starts.
export function checkFrom(checkedUntil, now, limit) {
  const thisMinute = Math.floor(now / 60000) * 60000 - 1;
  return Math.max(Math.min(checkedUntil, thisMinute), now - limit);
}
