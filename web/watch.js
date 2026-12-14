// The watch app's Bluetooth offer (watch/app/.../Protocol.kt mirrors this). The
// heart-rate part is the standard Bluetooth service, so any heart-rate strap
// works too, just without steps.

export const HEART_RATE_SERVICE = 0x180d;
export const HEART_RATE = 0x2a37;
export const SENSOR_SERVICE = "8f1d0001-6a2b-4c3d-9e4f-5a6b7c8d9e0f";
export const STEPS = "8f1d0002-6a2b-4c3d-9e4f-5a6b7c8d9e0f";
export const ACCEL = "8f1d0003-6a2b-4c3d-9e4f-5a6b7c8d9e0f";
export const SENSORS = "8f1d0004-6a2b-4c3d-9e4f-5a6b7c8d9e0f";
export const VITALS = "8f1d0005-6a2b-4c3d-9e4f-5a6b7c8d9e0f";
// Vendor sensor type whose first value is the estimated body temperature in
// Celsius (Xiaomi Watch 2 Pro, com.google.wear.sensor.algo.temperature).
export const BODY_TEMPERATURE = 65591;
export const SENSOR_PAGE = 400;
// A reading older than this no longer describes the walker.
export const FRESH_MS = 10_000;

// Heart Rate Measurement: bit 0 of the flags says whether the value is 16 bit.
export function parseHeartRate(view) {
  if (view.byteLength < 2) return null;
  const wide = view.getUint8(0) & 1;
  if (wide && view.byteLength < 3) return null;
  return wide ? view.getUint16(1, true) : view.getUint8(1);
}

export function parseSteps(view) {
  return view.byteLength === 4 ? view.getUint32(0, true) : null;
}

// Index of the first sample, then x, y, z per sample in g.
export function parseAccel(view) {
  if (view.byteLength < 8 || (view.byteLength - 2) % 6) return null;
  const samples = [];
  for (let at = 2; at < view.byteLength; at += 6) {
    samples.push([0, 2, 4].map((axis) => view.getInt16(at + axis, true) / 1000));
  }
  return { index: view.getUint16(0, true), samples };
}

// One reading of a vendor sensor: its type number and first three values.
export function parseVital(view) {
  if (view.byteLength !== 16) return null;
  return { type: view.getInt32(0, true), values: [4, 8, 12].map((at) => view.getFloat32(at, true)) };
}

// Remote control. The watch notifies REMOTE with [sequence, command] when a
// button is pressed there; the dashboard writes what the pad is doing to PAD
// so the watch can show it.
export const REMOTE = "8f1d0006-6a2b-4c3d-9e4f-5a6b7c8d9e0f";
export const PAD = "8f1d0007-6a2b-4c3d-9e4f-5a6b7c8d9e0f";
// Walks the watch recorded while it drove the pad itself: a JSON list of
// records, read page by page like the sensor list.
export const WALKS = "8f1d0008-6a2b-4c3d-9e4f-5a6b7c8d9e0f";
export const REMOTE_COMMANDS = { 1: "primary", 2: "stop", 3: "faster", 4: "slower", 5: "fasterHalf", 6: "slowerHalf" };
export const PAD_STATES = ["off", "stopped", "starting", "running", "paused"];

// The command a button press asks for, or null for one already seen or unknown.
export function parseRemote(view, lastSequence) {
  if (view.byteLength < 2 || view.getUint8(0) === lastSequence) return null;
  const command = REMOTE_COMMANDS[view.getUint8(1)];
  return command ? { sequence: view.getUint8(0), command } : null;
}

// state, then speed and target in metres an hour, then today's and the goal's metres.
export function encodePad({ state, speed, target, today, goal }) {
  const view = new DataView(new ArrayBuffer(13));
  view.setUint8(0, Math.max(0, PAD_STATES.indexOf(state)));
  view.setUint16(1, speed, true);
  view.setUint16(3, target, true);
  view.setUint32(5, Math.round(today), true);
  view.setUint32(9, Math.round(goal), true);
  return new Uint8Array(view.buffer);
}

// When the watch holds the pad itself, it reports the pad and the walk in
// progress on LIVE and takes commands on COMMAND, so the dashboard can follow
// and steer through it.
export const LIVE = "8f1d0009-6a2b-4c3d-9e4f-5a6b7c8d9e0f";
export const COMMAND = "8f1d000a-6a2b-4c3d-9e4f-5a6b7c8d9e0f";
const COMMANDS = { stop: 2, speed: 7, start: 8, pause: 9 };

// Speeds in metres an hour. `walk` is null between walks; its start is in
// milliseconds, whole seconds, and matches the record the watch saves.
export function parseLive(view) {
  if (view.byteLength !== 20) return null;
  const start = view.getUint32(7, true) * 1000;
  return {
    state: PAD_STATES[view.getUint8(0)] ?? "off",
    speed: view.getUint16(1, true),
    target: view.getUint16(3, true),
    maxSpeed: view.getUint16(5, true),
    walk: start
      ? {
          start,
          seconds: view.getUint16(11, true),
          distance: view.getUint16(13, true),
          steps: view.getUint16(15, true),
          kcal: view.getUint16(17, true),
          heartRate: view.getUint8(19) || null,
        }
      : null,
  };
}

// The bytes for one of "start", "pause", "stop" or "speed" (which carries the target), or null.
export function encodeCommand(kind, target = 0) {
  if (!COMMANDS[kind]) return null;
  const view = new DataView(new ArrayBuffer(3));
  view.setUint8(0, COMMANDS[kind]);
  view.setUint16(1, kind === "speed" ? target : 0, true);
  return new Uint8Array(view.buffer);
}

export const ACCEL_HZ = 25;

// Steps a minute from the strength of wrist acceleration (in g, sampled at
// `hz`), or null when there is no clear walking rhythm. It looks for the delay
// at which the signal best repeats itself, within what a footfall can take
// (0.4 to 0.8 s), so it also works on the small jolts that reach a wrist
// resting on a desk.
export function cadenceFrom(strengths, hz = ACCEL_HZ) {
  const n = strengths.length;
  if (n < hz * 4) return null;
  const mean = strengths.reduce((a, b) => a + b, 0) / n;
  const x = strengths.map((v) => v - mean);
  const power = x.reduce((a, v) => a + v * v, 0) / n;
  if (power < 0.005 ** 2) return null;
  const repeat = (lag) => {
    let sum = 0;
    for (let i = lag; i < n; i++) sum += x[i] * x[i - lag];
    return sum / (n - lag) / power;
  };
  const from = Math.round(hz * 0.4);
  const to = Math.round(hz * 0.8);
  const scores = [];
  for (let lag = from - 1; lag <= to + 1; lag++) scores.push(repeat(lag));
  let best = 1;
  for (let i = 1; i < scores.length - 1; i++) if (scores[i] > scores[best]) best = i;
  const [before, peak, after] = [scores[best - 1], scores[best], scores[best + 1]];
  if (peak < 0.5 || peak < before || peak < after) return null;
  // The true peak lies between samples: fit a parabola through its neighbours.
  const curve = before - 2 * peak + after;
  const lag = from - 1 + best + (curve ? (0.5 * (before - after)) / curve : 0);
  return Math.round((60 * hz) / lag);
}

// The walks the watch recorded on its own, or none if they cannot be read.
export async function readWalks(characteristic) {
  try {
    const walks = JSON.parse(await readSensorList(characteristic));
    return Array.isArray(walks) ? walks : [];
  } catch {
    return [];
  }
}

// Text the watch serves in pages: write the page number, then read it.
export async function readSensorList(characteristic) {
  const pages = [];
  for (let page = 0; page < 40; page++) {
    await characteristic.writeValueWithResponse(Uint8Array.of(page));
    const bytes = new Uint8Array((await characteristic.readValue()).buffer);
    pages.push(bytes);
    if (bytes.length < SENSOR_PAGE) break;
  }
  return new TextDecoder().decode(await new Blob(pages).arrayBuffer());
}
