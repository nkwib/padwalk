import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { measure, locate, progress, distanceSince } from "./expedition.js";

const load = async (id) => JSON.parse(await readFile(new URL(`./routes/${id}.json`, import.meta.url)));

// Roughly 1 km north, then 1 km east, declared as a 2400 m route.
const corner = {
  metres: 2400,
  line: [[0, 0], [0.009, 0], [0.009, 0.009]],
  spots: [{ at: 0, i: 0 }, { at: 1000, i: 1 }, { at: 2400, i: 2 }],
};

test("marks are rescaled between spots to the routed distance", () => {
  assert.deepEqual(measure(corner).map(Math.round), [0, 1000, 2400]);
});

test("locate interpolates along the line and clamps at both ends", () => {
  const marks = measure(corner);
  const start = locate(corner, marks, -5);
  assert.deepEqual(start.point, [0, 0]);
  const mid = locate(corner, marks, 500);
  assert.equal(mid.point[0].toFixed(4), "0.0045");
  assert.equal(mid.behind.length, 2);
  const turned = locate(corner, marks, 1700);
  assert.equal(turned.point[0], 0.009);
  assert.equal(turned.point[1].toFixed(4), "0.0045");
  assert.equal(turned.behind.length, 3);
  assert.deepEqual(locate(corner, marks, 99_999).point, [0.009, 0.009]);
});

test("progress counts reached spots and names the next one", () => {
  assert.deepEqual(progress(corner, 0), { walked: 0, reached: 1, next: corner.spots[1], finished: false });
  assert.equal(progress(corner, 999).reached, 1);
  assert.equal(progress(corner, 1000).reached, 2);
  assert.deepEqual(progress(corner, 5000), { walked: 2400, reached: 3, next: null, finished: true });
});

test("only walks after the start count", () => {
  const walks = [{ start: 100, distance: 500 }, { start: 200, distance: 700 }, { start: 300, distance: 40 }];
  assert.equal(distanceSince(walks, 200), 740);
  assert.equal(distanceSince(walks, 999), 0);
});

test("built routes are consistent", async () => {
  const index = JSON.parse(await readFile(new URL("./routes/index.json", import.meta.url)));
  assert.deepEqual(index.map((r) => r.id), ["rome", "everest", "camino"]);
  for (const { id, metres } of index) {
    const route = await load(id);
    assert.equal(route.metres, metres);
    assert.equal(route.spots[0].at, 0);
    assert.equal(route.spots.at(-1).at, route.metres);
    for (let i = 1; i < route.spots.length; i++) assert.ok(route.spots[i].at > route.spots[i - 1].at);
    for (const spot of route.spots) assert.ok(spot.name && spot.text && spot.page.startsWith("https://en.wikipedia.org/"));
    const marks = measure(route);
    assert.equal(marks.length, route.line.length);
    assert.equal(Math.round(marks.at(-1)), route.metres);
    // Each spot sits where the line passes close to its own coordinates: within
    // 150 m in a city, looser on long routes where a spot is a whole town.
    const tolerance = route.metres < 20_000 ? 150 : 2000;
    for (const spot of route.spots) {
      const [lat, lon] = locate(route, marks, spot.at).point;
      const metresOff = Math.hypot((lat - spot.lat) * 111_000, (lon - spot.lon) * 111_000 * Math.cos((lat * Math.PI) / 180));
      assert.ok(metresOff < tolerance, `${id} ${spot.name} is ${Math.round(metresOff)} m off the line`);
    }
  }
});

test("the Rome walk has a video at every spot", async () => {
  const rome = await load("rome");
  assert.equal(rome.spots.length, 8);
  for (const spot of rome.spots) assert.match(spot.video.id, /^[\w-]{11}$/);
});
