// Walk recording and statistics. Distances are metres, speeds are thousandths of km/h.

export const MIN_WALK_SECONDS = 30;

// ACSM walking equation on level ground: VO2 = 3.5 + 0.1 * metres per minute
// (ml/kg/min), and 1 litre of oxygen is about 5 kcal. This is gross energy,
// so it includes what the body would burn at rest over the same time.
export function kcalFor(seconds, metres, weightKg) {
  return ((3.5 * seconds) / 60 + 0.1 * metres) * (weightKg / 200);
}

// Energy from heart rate, Keytel et al. 2005 (kJ per minute, converted). Fitted
// on moderate exercise, so at a near-resting heart rate it can fall below what
// the body burns anyway: the floor is the resting rate of 1 kcal per kg per hour.
export function kcalFromHeart(seconds, heartRate, { weightKg, age, sex }) {
  const kj =
    sex === "female"
      ? -20.4022 + 0.4472 * heartRate - 0.1263 * weightKg + 0.074 * age
      : -55.0969 + 0.6309 * heartRate + 0.1988 * weightKg + 0.2017 * age;
  return (seconds / 60) * Math.max(kj / 4.184, weightKg / 60);
}

// Average walking stride is about 41.4% of height.
export function strideMetres(heightCm) {
  return heightCm * 0.00414;
}

// Tapping once per footfall at a steady belt speed gives the stride directly.
export const TAPS_NEEDED = 12;
export const TAP_RESET_MS = 2000;

// Stride and cadence from tap times (ms) at `speed`, or null when the rhythm is
// not a plausible walk. The median interval ignores a mistimed tap or two.
export function tapStride(times, speed) {
  const gaps = times.slice(1).map((t, i) => t - times[i]).sort((a, b) => a - b);
  if (gaps.length < TAPS_NEEDED - 1 || !(speed > 0)) return null;
  const mid = gaps.length >> 1;
  const median = gaps.length % 2 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2;
  if (median < 300 || median > 1500) return null;
  return { strideCm: Math.round((speed / 3600) * median) / 10, cadence: Math.round(60_000 / median) };
}

export function bmi({ weightKg, heightCm }) {
  if (!(weightKg > 0) || !(heightCm > 0)) return null;
  return weightKg / (heightCm / 100) ** 2;
}

export function openRun(now) {
  return {
    start: now,
    end: now,
    seconds: 0,
    distance: 0,
    steps: 0,
    padKcal: 0,
    topSpeed: 0,
    closed: false,
    watch: { steps: 0, stepSeconds: 0, motionSteps: 0, motionSeconds: 0, beats: 0, heartSeconds: 0, maxHeartRate: 0 },
  };
}

// The pad's counters may or may not reset between walks, so a run accumulates
// frame-to-frame deltas and treats a counter that went backwards as a reset.
const gained = (before, after) => (after >= before ? after - before : after);

export function advance(run, prev, cur, movingSeconds, now) {
  if (!prev) return { ...run, end: now, topSpeed: Math.max(run.topSpeed, cur.speed) };
  return {
    ...run,
    end: now,
    seconds: run.seconds + movingSeconds,
    distance: run.distance + gained(prev.distance, cur.distance),
    steps: run.steps + gained(prev.steps, cur.steps),
    padKcal: run.padKcal + gained(prev.kcal, cur.kcal),
    topSpeed: Math.max(run.topSpeed, cur.speed),
  };
}

// How long after its last frame an interrupted walk can still be continued.
export const RESUME_MS = 120_000;

// What has to survive a reload or a dropped link to continue a walk: the run
// and the pad's counters at its last frame.
export function checkpoint(run, cur) {
  return { run, last: { distance: cur.distance, steps: cur.steps, kcal: cur.kcal, state: cur.state } };
}

// The saved run carried on to the frame `cur`, or null when the belt has
// stopped or the gap is too long. What the pad counted during the gap is
// added. The gap counts as walking time only if the belt was running on both
// sides of it.
export function resumeRun(saved, cur, now) {
  if (!saved?.run || !saved.last || cur.state === "stopped") return null;
  const gap = now - saved.run.end;
  if (!(gap >= 0 && gap <= RESUME_MS)) return null;
  const walking = saved.last.state === "running" && cur.state === "running";
  return { ...advance(saved.run, saved.last, cur, walking ? gap / 1000 : 0, now), closed: false };
}

// Adds what the watch measured over the last `movingSeconds`. `before` and
// `after` are { steps, heartRate, cadence }, each null while the watch has no
// fresh value. Cadence (steps a minute, read from wrist motion) is a second way
// to count steps, for when the watch's own pedometer misses them.
export function sense(run, before, after, movingSeconds) {
  const watch = { ...openRun(0).watch, ...run.watch };
  if (after.steps !== null && before.steps !== null) {
    watch.steps += gained(before.steps, after.steps);
    watch.stepSeconds += movingSeconds;
  }
  if (after.cadence != null) {
    watch.motionSteps += (after.cadence / 60) * movingSeconds;
    watch.motionSeconds += movingSeconds;
  }
  if (after.heartRate !== null) {
    watch.beats += after.heartRate * movingSeconds;
    watch.heartSeconds += movingSeconds;
    watch.maxHeartRate = Math.max(watch.maxHeartRate, after.heartRate);
  }
  return { ...run, watch };
}

// The watch's steps count only if it was listening for nearly the whole walk.
const WATCH_COVERAGE = 0.9;

export function toRecord(run, profile = {}) {
  const watch = { ...openRun(0).watch, ...run.watch };
  const covers = (seconds) => !profile.ignoreWatchSteps && seconds >= run.seconds * WATCH_COVERAGE;
  const counted = covers(watch.stepSeconds) ? watch.steps : 0;
  const felt = covers(watch.motionSeconds) ? Math.round(watch.motionSteps) : 0;
  // A wrist resting on a desk hides steps from the pedometer, never adds any.
  const watchSteps = Math.max(counted, felt);
  const watched = watchSteps > 0;
  const age = profile.birthYear > 0 ? new Date(run.start).getFullYear() - profile.birthYear : 0;
  const heartRate = watch.heartSeconds > 0 ? Math.round(watch.beats / watch.heartSeconds) : null;
  const byHeart =
    run.seconds > 0 &&
    watch.heartSeconds >= run.seconds * WATCH_COVERAGE &&
    profile.weightKg > 0 &&
    age > 0 &&
    (profile.sex === "female" || profile.sex === "male");
  // A tapped stride beats the pad's count. Height is only a fallback for a pad
  // that counts nothing.
  const stride =
    profile.strideCm > 0
      ? profile.strideCm / 100
      : run.steps === 0 && profile.heightCm > 0
        ? strideMetres(profile.heightCm)
        : null;
  const estimated = !watched && stride !== null && run.distance > 0;
  const stepSource = watched ? (felt > counted ? "motion" : "watch") : !estimated ? "pad" : profile.strideCm > 0 ? "stride" : "height";
  return {
    start: run.start,
    end: run.end,
    seconds: Math.round(run.seconds),
    distance: run.distance,
    steps: watched ? watchSteps : estimated ? Math.round(run.distance / stride) : run.steps,
    stepsEstimated: estimated,
    stepSource,
    heartRate,
    maxHeartRate: watch.maxHeartRate || null,
    kcal: Math.round(
      byHeart
        ? kcalFromHeart(run.seconds, heartRate, { ...profile, age })
        : profile.weightKg > 0
          ? kcalFor(run.seconds, run.distance, profile.weightKg)
          : run.padKcal,
    ),
    kcalSource: byHeart ? "heart" : profile.weightKg > 0 ? "weight" : "pad",
    topSpeed: run.topSpeed,
  };
}

export function isRecord(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    ["start", "end", "seconds", "distance", "steps", "kcal", "topSpeed"].every((k) => Number.isFinite(value[k])) &&
    (value.heartRate == null || Number.isFinite(value.heartRate))
  );
}

export function dayStart(time, daysAgo = 0) {
  const d = new Date(time);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - daysAgo);
  return d.getTime();
}

function total(walks) {
  const sum = { walks: walks.length, seconds: 0, distance: 0, steps: 0, kcal: 0 };
  for (const w of walks) {
    sum.seconds += w.seconds;
    sum.distance += w.distance;
    sum.steps += w.steps;
    sum.kcal += w.kcal;
  }
  return sum;
}

export function summarize(walks, now) {
  const since = (t) => total(walks.filter((w) => w.start >= t));
  return { today: since(dayStart(now)), week: since(dayStart(now, 6)), all: total(walks) };
}

export function daily(walks, days, now) {
  const out = [];
  for (let ago = days - 1; ago >= 0; ago--) {
    const from = dayStart(now, ago);
    const to = dayStart(now, ago - 1);
    out.push({ day: from, ...total(walks.filter((w) => w.start >= from && w.start < to)) });
  }
  return out;
}

// What an export file holds. Older exports are a bare list of walks; newer
// ones also carry the settings, the expedition and the theme, so a browser
// (or another address for the same page) can be set up from one file.
export function readBackup(parsed) {
  const full = parsed !== null && typeof parsed === "object" && !Array.isArray(parsed);
  const walks = full ? parsed.walks : parsed;
  if (!Array.isArray(walks) || !walks.every(isRecord)) return null;
  const object = (value) => (value !== null && typeof value === "object" && !Array.isArray(value) ? value : null);
  return {
    walks,
    profile: full ? object(parsed.profile) : null,
    expedition: full ? object(parsed.expedition) : null,
    theme: full && ["light", "dark", "auto"].includes(parsed.theme) ? parsed.theme : null,
  };
}
