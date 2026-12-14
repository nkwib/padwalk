// Position along a mapped route. A route is { metres, line: [[lat, lon], ...],
// spots: [{ at, ... }] }, built by tools/build-routes.mjs.

function metresBetween([lat1, lon1], [lat2, lon2]) {
  const rad = Math.PI / 180;
  const a =
    Math.sin(((lat2 - lat1) * rad) / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lon2 - lon1) * rad) / 2) ** 2;
  return 12_742_000 * Math.asin(Math.sqrt(a));
}

// Running length at each point of the line. The stored line is thinned, so its
// own length runs short: each stretch between two spots is rescaled to the
// routed distance between them, which keeps the dot exact at every spot.
export function measure(route) {
  const marks = [0];
  for (let k = 1; k < route.spots.length; k++) {
    const a = route.spots[k - 1];
    const b = route.spots[k];
    const raw = [0];
    for (let i = a.i + 1; i <= b.i; i++) raw.push(raw.at(-1) + metresBetween(route.line[i - 1], route.line[i]));
    const scale = (b.at - a.at) / (raw.at(-1) || 1);
    for (let n = 1; n < raw.length; n++) marks.push(a.at + raw[n] * scale);
  }
  return marks;
}

// Where `metres` along the route falls: the point, and the line walked so far.
export function locate(route, marks, metres) {
  const walked = Math.min(Math.max(metres, 0), route.metres);
  let i = 1;
  while (i < marks.length - 1 && marks[i] < walked) i++;
  const share = (walked - marks[i - 1]) / (marks[i] - marks[i - 1] || 1);
  const [lat1, lon1] = route.line[i - 1];
  const [lat2, lon2] = route.line[i];
  const point = [lat1 + (lat2 - lat1) * share, lon1 + (lon2 - lon1) * share];
  return { point, behind: [...route.line.slice(0, i), point] };
}

export function progress(route, metres) {
  const walked = Math.min(Math.max(metres, 0), route.metres);
  const reached = route.spots.filter((s) => s.at <= walked).length;
  return { walked, reached, next: route.spots[reached] ?? null, finished: walked >= route.metres };
}

// Distance walked since the expedition began.
export function distanceSince(walks, startedAt) {
  return walks.reduce((sum, w) => (w.start >= startedAt ? sum + w.distance : sum), 0);
}
