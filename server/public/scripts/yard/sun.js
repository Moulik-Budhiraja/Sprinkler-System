// The scene's day runs from sunrise at 6 to sunset at 18, whatever the season.
// This turns a real moment into that clock, so summer evenings stay light.

const HOUR = 3600000;
const radians = (degrees) => (degrees * Math.PI) / 180;

export function sunTimes(date, { latitude = 45, longitude } = {}) {
  const newYear = Date.UTC(date.getFullYear(), 0, 1);
  const midnight = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const dayOfYear = (midnight - newYear) / (24 * HOUR);
  const winterOffset = Math.max(
    new Date(date.getFullYear(), 0, 1).getTimezoneOffset(),
    new Date(date.getFullYear(), 6, 1).getTimezoneOffset()
  );
  const east = longitude ?? -winterOffset / 4;

  const turn = (2 * Math.PI * (dayOfYear - 80)) / 365;
  const wobble = 9.87 * Math.sin(2 * turn) - 7.53 * Math.cos(turn) - 1.5 * Math.sin(turn); // minutes
  const tilt = radians(23.44) * Math.sin(turn);
  const at = radians(latitude);
  const angle = (Math.sin(radians(-0.83)) - Math.sin(at) * Math.sin(tilt)) / (Math.cos(at) * Math.cos(tilt));
  const half = (Math.acos(Math.min(1, Math.max(-1, angle))) * 12) / Math.PI;

  const noon = 12 - east / 15 - wobble / 60 - date.getTimezoneOffset() / 60;
  return { rise: noon - half, set: noon + half };
}

export function sceneHour(date, place) {
  const { rise, set } = sunTimes(date, place);
  const now = date.getHours() + date.getMinutes() / 60;
  if (now < rise) return Math.max(-3, 6 - (rise - now));
  if (now > set) return Math.min(27, 18 + (now - set));
  return 6 + (12 * (now - rise)) / (set - rise);
}

export const isNight = (hour) => hour < 6.1 || hour > 17.9;
