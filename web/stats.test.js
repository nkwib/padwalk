import test from "node:test";
import assert from "node:assert/strict";
import {
  kcalFor,
  strideMetres,
  bmi,
  openRun,
  advance,
  toRecord,
  isRecord,
  summarize,
  daily,
  RESUME_MS,
  checkpoint,
  resumeRun,
  TAPS_NEEDED,
  tapStride,
  sense,
  kcalFromHeart,
  readBackup,
} from "./stats.js";

const frame = (over) => ({ speed: 0, distance: 0, steps: 0, kcal: 0, ...over });

test("energy follows the ACSM walking equation", () => {
  // One hour at 4 km/h for 80 kg: (3.5 + 0.1 * 66.67) * 80 / 200 * 60
  assert.equal(Math.round(kcalFor(3600, 4000, 80)), 244);
  assert.equal(kcalFor(0, 0, 80), 0);
});

test("stride and BMI derive from the profile", () => {
  assert.equal(strideMetres(180).toFixed(3), "0.745");
  assert.equal(bmi({ weightKg: 80, heightCm: 180 }).toFixed(1), "24.7");
  assert.equal(bmi({ weightKg: 80 }), null);
});

test("a run accumulates deltas and survives a counter reset", () => {
  let run = openRun(1000);
  const frames = [
    frame({ speed: 0, distance: 500, steps: 700, kcal: 30 }),
    frame({ speed: 1000, distance: 0, steps: 0, kcal: 0 }),
    frame({ speed: 3000, distance: 2, steps: 3, kcal: 0 }),
    frame({ speed: 3200, distance: 5, steps: 6, kcal: 1 }),
  ];
  for (let i = 1; i < frames.length; i++) run = advance(run, frames[i - 1], frames[i], 1, 1000 + i * 1000);
  assert.deepEqual(run, {
    start: 1000,
    end: 4000,
    seconds: 3,
    distance: 5,
    steps: 6,
    padKcal: 1,
    topSpeed: 3200,
    closed: false,
    watch: openRun(0).watch,
  });
});

test("the first frame after connecting adds nothing", () => {
  const run = advance(openRun(0), null, frame({ speed: 2500, distance: 900, steps: 1200, kcal: 60 }), 1, 1000);
  assert.equal(run.distance, 0);
  assert.equal(run.seconds, 0);
  assert.equal(run.topSpeed, 2500);
});

test("a record uses the profile when it has one and the pad otherwise", () => {
  const run = { ...openRun(0), end: 3_600_000, seconds: 3600, distance: 4000, steps: 0, padKcal: 199, topSpeed: 4000 };
  const bare = toRecord(run);
  assert.equal(bare.kcal, 199);
  assert.equal(bare.steps, 0);
  assert.equal(bare.stepsEstimated, false);
  const mine = toRecord(run, { weightKg: 80, heightCm: 180 });
  assert.equal(mine.kcal, 244);
  assert.equal(mine.steps, 5368);
  assert.equal(mine.stepsEstimated, true);
  assert.equal(toRecord({ ...run, steps: 5100 }, { heightCm: 180 }).steps, 5100);
  assert.ok(isRecord(mine));
  assert.ok(!isRecord({ start: 1 }));
});

test("summaries and daily totals bucket by local day", () => {
  const now = new Date(2026, 11, 14, 15, 0).getTime();
  const at = (daysAgo, hour) => new Date(2026, 11, 14 - daysAgo, hour).getTime();
  const walk = (start, distance) => ({ start, end: start, seconds: 600, distance, steps: 100, kcal: 10, topSpeed: 3000 });
  const walks = [walk(at(0, 9), 1000), walk(at(0, 13), 500), walk(at(3, 23), 2000), walk(at(10, 8), 4000)];
  const sum = summarize(walks, now);
  assert.equal(sum.today.distance, 1500);
  assert.equal(sum.today.walks, 2);
  assert.equal(sum.week.distance, 3500);
  assert.equal(sum.all.distance, 7500);
  assert.equal(sum.all.seconds, 2400);
  const days = daily(walks, 14, now);
  assert.equal(days.length, 14);
  assert.equal(days[13].distance, 1500);
  assert.equal(days[10].distance, 2000);
  assert.equal(days[3].distance, 4000);
  assert.equal(days[0].distance, 0);
});

test("an interrupted walk continues with what the pad counted meanwhile", () => {
  const at = (distance, state = "running") => ({ speed: 4000, distance, steps: distance, kcal: 0, state });
  const run = { ...openRun(1000), end: 61_000, seconds: 60, distance: 66, steps: 66 };
  const saved = JSON.parse(JSON.stringify(checkpoint(run, at(500))));

  const resumed = resumeRun(saved, at(533), 91_000);
  assert.deepEqual(
    { start: resumed.start, end: resumed.end, seconds: resumed.seconds, distance: resumed.distance, closed: resumed.closed },
    { start: 1000, end: 91_000, seconds: 90, distance: 99, closed: false },
  );

  assert.equal(resumeRun(saved, at(533, "paused"), 91_000).seconds, 60);
  assert.equal(resumeRun(saved, at(12), 91_000).distance, 78, "counter reset during the gap");
  assert.equal(resumeRun(saved, at(533, "stopped"), 91_000), null);
  assert.equal(resumeRun(saved, at(533), 61_000 + RESUME_MS + 1), null);
  assert.equal(resumeRun(null, at(533), 91_000), null);
});

test("tapping the steps gives the stride", () => {
  const taps = Array.from({ length: TAPS_NEEDED }, (_, i) => i * 600);
  assert.deepEqual(tapStride(taps, 4000), { strideCm: 66.7, cadence: 100 });
  const sloppy = taps.map((t, i) => (i === 5 ? t + 150 : t));
  assert.deepEqual(tapStride(sloppy, 4000), { strideCm: 66.7, cadence: 100 });
  assert.equal(tapStride(taps.slice(1), 4000), null, "too few taps");
  assert.equal(tapStride(taps.map((t) => t / 4), 4000), null, "too fast to be steps");
  assert.equal(tapStride(taps, 0), null);
});

test("a tapped stride replaces the pad's step count", () => {
  const run = { ...openRun(0), end: 600_000, seconds: 600, distance: 667, steps: 400 };
  assert.equal(toRecord(run, {}).steps, 400);
  const record = toRecord(run, { strideCm: 66.7, heightCm: 178 });
  assert.equal(record.steps, 1000);
  assert.equal(record.stepsEstimated, true);
});

test("the watch supplies steps and heart rate when it covers the walk", () => {
  let run = { ...openRun(0), seconds: 100, distance: 100, steps: 50 };
  run = sense(run, { steps: null, heartRate: null }, { steps: 10, heartRate: 100 }, 1);
  run = sense(run, { steps: 10, heartRate: 100 }, { steps: 60, heartRate: 110 }, 49);
  run = sense(run, { steps: 60, heartRate: 110 }, { steps: 160, heartRate: 120 }, 50);
  const record = toRecord(run, { strideCm: 50 });
  assert.equal(record.steps, 150);
  assert.equal(record.stepSource, "watch");
  assert.equal(record.stepsEstimated, false);
  assert.equal(record.heartRate, 115);
  assert.equal(record.maxHeartRate, 120);

  assert.equal(toRecord(run, { strideCm: 50, ignoreWatchSteps: true }).stepSource, "stride");
  const late = sense({ ...openRun(0), seconds: 100, distance: 100, steps: 50 }, { steps: 0, heartRate: null }, { steps: 40, heartRate: null }, 30);
  assert.deepEqual([toRecord(late).steps, toRecord(late).stepSource, toRecord(late).heartRate], [50, "pad", null]);
  const old = toRecord({ start: 0, end: 1, seconds: 60, distance: 60, steps: 80, padKcal: 3, topSpeed: 4000 });
  assert.deepEqual([old.steps, old.stepSource, old.heartRate], [80, "pad", null], "runs saved before the watch existed");
});

test("calories from heart rate", () => {
  const man = { weightKg: 80, age: 35, sex: "male" };
  assert.equal(Math.round(kcalFromHeart(3600, 110, man)), 534);
  assert.equal(Math.round(kcalFromHeart(3600, 110, { weightKg: 65, age: 35, sex: "female" })), 332);
  assert.equal(Math.round(kcalFromHeart(3600, 50, man)), 80, "never below resting");

  let run = { ...openRun(Date.UTC(2026, 5, 1)), seconds: 3600, distance: 4000 };
  run = sense(run, { steps: null, heartRate: null }, { steps: null, heartRate: 110 }, 3600);
  const profile = { weightKg: 80, birthYear: 1991, sex: "male" };
  assert.deepEqual([toRecord(run, profile).kcal, toRecord(run, profile).kcalSource], [534, "heart"]);
  assert.deepEqual([toRecord(run, { weightKg: 80 }).kcal, toRecord(run, { weightKg: 80 }).kcalSource], [244, "weight"]);
  assert.equal(toRecord({ ...run, seconds: 7200 }, profile).kcalSource, "weight", "heart rate covers half the walk");
});

test("wrist motion counts steps the pedometer missed", () => {
  const still = { steps: 100, heartRate: null, cadence: 100 };
  let run = { ...openRun(0), seconds: 60, distance: 60, steps: 0 };
  run = sense(run, { steps: 100, heartRate: null }, { ...still, steps: 110 }, 60);
  assert.deepEqual([toRecord(run).steps, toRecord(run).stepSource], [100, "motion"]);
  let swinging = { ...openRun(0), seconds: 60, distance: 60, steps: 0 };
  swinging = sense(swinging, { steps: 0, heartRate: null }, { steps: 104, heartRate: null, cadence: 100 }, 60);
  assert.deepEqual([toRecord(swinging).steps, toRecord(swinging).stepSource], [104, "watch"]);
});

test("reading an export file", () => {
  const walk = toRecord({ ...openRun(1000), seconds: 60, distance: 50 });
  assert.deepEqual(readBackup([walk]), { walks: [walk], profile: null, expedition: null, theme: null });
  const full = { walks: [walk], profile: { weightKg: 70 }, expedition: { id: "rome" }, theme: "dark" };
  assert.deepEqual(readBackup(full), full);
  assert.equal(readBackup({ walks: [walk], profile: [1], theme: "pink" }).profile, null);
  assert.equal(readBackup({ walks: [walk], theme: "pink" }).theme, null);
  assert.equal(readBackup({ profile: {} }), null);
  assert.equal(readBackup([{ nonsense: true }]), null);
  assert.equal(readBackup(null), null);
});
