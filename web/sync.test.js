import test from "node:test";
import assert from "node:assert/strict";
import { emptyCopy, merge, readCopy } from "./sync.js";

const walk = (start, end = start + 60_000, extra = {}) => ({ start, end, seconds: (end - start) / 1000, distance: 100, steps: 150, kcal: 7, topSpeed: 3000, ...extra });

test("walks from two devices are combined", () => {
  const mac = { ...emptyCopy(), walks: [walk(3000), walk(1000)] };
  const phone = { ...emptyCopy(), walks: [walk(2000), walk(1000)] };
  assert.deepEqual(merge(mac, phone).walks.map((w) => w.start), [3000, 2000, 1000]);
});

test("merging is the same in either order and stable when repeated", () => {
  const a = { ...emptyCopy(), walks: [walk(1000, 5000), walk(2000)], deleted: [7], profile: { weightKg: 70 }, profileAt: 5 };
  const b = { ...emptyCopy(), walks: [walk(1000, 9000), walk(3000)], deleted: [2000], expedition: { id: "rome" }, expeditionAt: 9 };
  const ab = merge(a, b);
  assert.deepEqual(ab, merge(b, a));
  assert.deepEqual(merge(ab, a), ab);
  assert.deepEqual(merge(ab, ab), ab);
});

test("a walk still in progress is replaced by its longer copy", () => {
  const early = { ...emptyCopy(), walks: [walk(1000, 5000, { distance: 40 })] };
  const late = { ...emptyCopy(), walks: [walk(1000, 9000, { distance: 90 })] };
  assert.equal(merge(early, late).walks[0].distance, 90);
  assert.equal(merge(late, early).walks.length, 1);
});

test("a deleted walk stays deleted on every device", () => {
  const deleter = { ...emptyCopy(), deleted: [1000] };
  const other = { ...emptyCopy(), walks: [walk(1000), walk(2000)] };
  assert.deepEqual(merge(deleter, other).walks.map((w) => w.start), [2000]);
});

test("the later settings win, and the fuller ones when no time is known", () => {
  const old = { ...emptyCopy(), profile: { weightKg: 70, heightCm: 180 }, profileAt: 10 };
  const recent = { ...emptyCopy(), profile: { weightKg: 71 }, profileAt: 20 };
  assert.deepEqual(merge(old, recent).profile, { weightKg: 71 });
  const filled = { ...emptyCopy(), profile: { weightKg: 70, strideCm: 61 } };
  assert.deepEqual(merge(emptyCopy(), filled).profile, filled.profile);
  assert.deepEqual(merge({ ...emptyCopy(), profile: {} }, filled).profile, filled.profile);
  const left = { ...emptyCopy(), expedition: null, expeditionAt: 30 };
  const still = { ...emptyCopy(), expedition: { id: "rome" }, expeditionAt: 20 };
  assert.equal(merge(left, still).expedition, null, "leaving an expedition later beats being on it");
});

test("settings that differ with no time to go by still end up the same everywhere", () => {
  const a = { ...emptyCopy(), profile: { weightKg: 70 } };
  const b = { ...emptyCopy(), profile: { weightKg: 80 } };
  assert.deepEqual(merge(a, b), merge(b, a));
});

test("a walk carrying anything but numbers is refused", () => {
  const bad = walk(1, 2, { heartRate: "<img src=x onerror=alert(1)>" });
  assert.deepEqual(readCopy({ walks: [bad, walk(5)] }).walks, [walk(5)]);
});

test("copies from outside are checked", () => {
  assert.equal(readCopy(null), null);
  assert.equal(readCopy([]), null);
  assert.equal(readCopy({ walks: "no" }), null);
  assert.deepEqual(readCopy({}), emptyCopy());
  const read = readCopy({ walks: [walk(1), { junk: true }], deleted: [5, "x"], profile: [1], profileAt: -3, expedition: { id: "rome" }, expeditionAt: 8 });
  assert.deepEqual(read, { walks: [walk(1)], deleted: [5], profile: null, profileAt: 0, expedition: { id: "rome" }, expeditionAt: 8 });
});
