// Puts each zone's button over its sprinkler, pushed apart so none cover each other
// and kept inside `safe`, so a zone outside the view can still be picked. `walls` are the
// controls already on screen, which pins move out of the way of.

const GAP = 6;

// The shortest way off a wall that stays inside `safe`
function stepAside(box, wall, safe) {
  const wide = (box.width + wall.width) / 2 + GAP;
  const high = (box.height + wall.height) / 2 + GAP;
  const ways = [
    { x: wall.x - wide, y: box.y },
    { x: wall.x + wide, y: box.y },
    { x: box.x, y: wall.y - high },
    { x: box.x, y: wall.y + high },
  ].filter(
    ({ x, y }) =>
      x - box.width / 2 >= safe.left - 1 &&
      x + box.width / 2 <= safe.right + 1 &&
      y - box.height / 2 >= safe.top - 1 &&
      y + box.height / 2 <= safe.bottom + 1
  );
  const far = ({ x, y }) => Math.hypot(x - box.x, y - box.y);
  if (ways.length) Object.assign(box, ways.sort((a, b) => far(a) - far(b))[0]);
}

export function spread(items, safe, walls = []) {
  const boxes = items.map(({ x, y, width, height }) => ({ x, y, width, height }));
  const all = [...boxes, ...walls.map((wall) => ({ ...wall, still: true }))];
  const keepIn = (box) => {
    box.x = Math.min(safe.right - box.width / 2, Math.max(safe.left + box.width / 2, box.x));
    box.y = Math.min(safe.bottom - box.height / 2, Math.max(safe.top + box.height / 2, box.y));
  };
  boxes.forEach(keepIn);
  for (let round = 0; round < 40; round++) {
    let touched = false;
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        const [a, b] = [all[i], all[j]];
        const dx = (a.width + b.width) / 2 + GAP - Math.abs(b.x - a.x);
        const dy = (a.height + b.height) / 2 + GAP - Math.abs(b.y - a.y);
        if (dx <= 0.5 || dy <= 0.5) continue;
        touched = true;
        if (b.still) {
          stepAside(a, b, safe);
          continue;
        }
        const along = dx < dy ? "x" : "y";
        const push = (Math.min(dx, dy) / 2) * (b[along] >= a[along] ? 1 : -1);
        a[along] -= push;
        b[along] += push;
      }
    }
    boxes.forEach(keepIn);
    if (!touched) break;
  }
  return boxes;
}

export function placePins(yard, pins, stems, safe, walls) {
  for (const [zone, pin] of pins) stems.get(zone).hidden = pin.hidden;
  const list = [...pins].filter(([, pin]) => !pin.hidden);
  const spots = list.map(([zone]) => yard.screenAt(zone));
  const boxes = spread(
    list.map(([, pin], i) => ({
      x: spots[i].top.x,
      // High enough to leave the water in view, however small the yard is drawn
      y: Math.min(spots[i].top.y, spots[i].foot.y - (pin.classList.contains("zone--on") ? 76 : 36)),
      width: pin.offsetWidth,
      height: pin.offsetHeight,
    })),
    safe,
    walls
  );
  list.forEach(([zone, pin], i) => {
    const { x, y } = boxes[i];
    const { foot } = spots[i];
    pin.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;

    // A line down to the sprinkler, when the sprinkler is in view
    const stem = stems.get(zone);
    const inView = yard.placed(zone) && foot.x > safe.left && foot.x < safe.right && foot.y > safe.top && foot.y < safe.bottom + 60;
    stem.style.opacity = inView ? 1 : 0;
    stem.style.transform = `translate(${x}px, ${y}px) rotate(${Math.atan2(foot.y - y, foot.x - x)}rad)`;
    stem.style.width = `${Math.hypot(foot.x - x, foot.y - y)}px`;
  });
}
