import test from "node:test";
import assert from "node:assert/strict";
import { ROUTES, tour, week, badges } from "./game.js";

const at = (daysAgo, hour = 9) => new Date(2026, 11, 14 - daysAgo, hour).getTime();
const now = at(0, 15);
const walk = (start, distance) => ({ start, end: start + 1000, seconds: 600, distance, steps: 0, kcal: 0, topSpeed: 3000 });

test("routes are ordered by length and have unique ids", () => {
  assert.equal(new Set(ROUTES.map((r) => r.id)).size, ROUTES.length);
  for (let i = 1; i < ROUTES.length; i++) assert.ok(ROUTES[i].metres >= ROUTES[i - 1].metres);
  assert.equal(ROUTES.reduce((sum, r) => sum + r.metres, 0), 138_995);
});

test("an empty history starts at the first stop", () => {
  const t = tour([]);
  assert.equal(t.index, 0);
  assert.equal(t.into, 0);
  assert.ok(t.stops.every((s) => s.completedAt === null));
});

test("distance spills across stops and dates each one by the walk that finished it", () => {
  // 1500 + 1800 + 1800 = 5100, so 5200 m finishes three stops with 100 m to spare.
  const walks = [walk(at(2), 1000), walk(at(1), 4200), walk(at(3), 0)];
  const t = tour(walks);
  assert.equal(t.index, 3);
  assert.equal(t.into, 100);
  assert.equal(t.stops[0].completedAt, at(1) + 1000);
  assert.equal(t.stops[2].completedAt, at(1) + 1000);
  assert.equal(t.stops[3].completedAt, null);
});

test("a finished tour stays finished", () => {
  const t = tour([walk(at(0), 200_000)]);
  assert.equal(t.index, ROUTES.length);
  assert.equal(t.into, 0);
});

test("the week marks the days that met the goal", () => {
  const days = week([walk(at(0), 1200), walk(at(0, 13), 900), walk(at(2), 1999), walk(at(6), 2000), walk(at(7), 9000)], 2000, now);
  assert.deepEqual(days.map((d) => d.met), [true, false, false, false, false, false, true]);
  assert.equal(days[6].distance, 2100);
});

test("badges need goal days close enough together", () => {
  const earned = (walks) => Object.fromEntries(badges(walks, 2000).map((b) => [b.id, b.earnedAt]));
  assert.deepEqual(earned([]), { first: null, three: null, five: null, seven: null, thirty: null });

  const spread = [walk(at(20), 2000), walk(at(10), 2000), walk(at(0), 2000)];
  assert.equal(earned(spread).first, at(20, 0));
  assert.equal(earned(spread).three, null);

  const close = [walk(at(6), 2000), walk(at(3), 2500), walk(at(0), 2000), walk(at(1), 500)];
  assert.equal(earned(close).three, at(0, 0));
  assert.equal(earned(close).five, null);

  const streak = Array.from({ length: 7 }, (_, i) => walk(at(i), 2000));
  assert.equal(earned(streak).five, at(2, 0));
  assert.equal(earned(streak).seven, at(0, 0));
  assert.equal(earned(streak).thirty, null);

  const gapped = [0, 1, 2, 3, 4, 5, 7].map((i) => walk(at(i), 2000));
  assert.equal(earned(gapped).seven, null);
});
