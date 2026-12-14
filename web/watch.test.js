import test from "node:test";
import assert from "node:assert/strict";
import { parseHeartRate, parseSteps, parseAccel, parseVital, cadenceFrom, parseRemote, encodePad, parseLive, encodeCommand } from "./watch.js";

const view = (...bytes) => new DataView(Uint8Array.from(bytes).buffer);

test("heart rate in both widths", () => {
  assert.equal(parseHeartRate(view(0x00, 97)), 97);
  assert.equal(parseHeartRate(view(0x01, 0x2c, 0x01)), 300);
  assert.equal(parseHeartRate(view(0x16, 97, 1, 2)), 97, "extra fields are ignored");
  assert.equal(parseHeartRate(view(0x01, 97)), null);
  assert.equal(parseHeartRate(view(0x00)), null);
});

test("steps are a little-endian u32", () => {
  assert.equal(parseSteps(view(0x39, 0x30, 0, 0)), 12345);
  assert.equal(parseSteps(view(1, 2)), null);
});

test("accelerometer batches", () => {
  const batch = parseAccel(view(0x10, 0x00, 0xe8, 0x03, 0x18, 0xfc, 0x00, 0x00, 0xf4, 0x01, 0x00, 0x00, 0x0c, 0xfe));
  assert.deepEqual(batch, { index: 16, samples: [[1, -1, 0], [0.5, 0, -0.5]] });
  assert.equal(parseAccel(view(0, 0, 1, 2, 3)), null);
});

test("vendor sensor readings", () => {
  const bytes = new DataView(new ArrayBuffer(16));
  bytes.setInt32(0, 65596, true);
  bytes.setFloat32(4, 97, true);
  bytes.setFloat32(8, 0.5, true);
  bytes.setFloat32(12, NaN, true);
  assert.deepEqual(parseVital(bytes), { type: 65596, values: [97, 0.5, NaN] });
  assert.equal(parseVital(view(1, 2, 3)), null);
});

test("cadence from wrist motion", () => {
  // Deterministic noise so the test does not flake.
  let seed = 7;
  const noise = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648 - 0.5);
  const walk = (stepsPerMinute, jolt, seconds = 8) =>
    Array.from({ length: seconds * 25 }, (_, i) => {
      const phase = ((i / 25) * stepsPerMinute) / 60;
      return 1 + jolt * Math.exp(-((phase % 1) * 6)) + 0.004 * noise();
    });
  for (const pace of [84, 100, 112, 126]) {
    const found = cadenceFrom(walk(pace, 0.05));
    assert.ok(Math.abs(found - pace) <= 2, `${pace} read as ${found}`);
  }
  assert.ok(Math.abs(cadenceFrom(walk(100, 0.5)) - 100) <= 2, "strong swing");
  assert.equal(cadenceFrom(walk(100, 0)), null, "a still wrist");
  assert.equal(cadenceFrom(Array.from({ length: 200 }, () => 1 + 0.2 * noise())), null, "shaking without rhythm");
  assert.equal(cadenceFrom(walk(100, 0.05, 2)), null, "too little data");
});

test("remote control packets", () => {
  const press = (...bytes) => new DataView(Uint8Array.from(bytes).buffer);
  assert.deepEqual(parseRemote(press(7, 2), 6), { sequence: 7, command: "stop" });
  assert.equal(parseRemote(press(7, 2), 7), null, "the same press delivered twice");
  assert.equal(parseRemote(press(8, 9), 7), null, "unknown command");
  assert.equal(parseRemote(press(8), 7), null);
  assert.deepEqual(
    [...encodePad({ state: "running", speed: 3500, target: 4000, today: 1234.4, goal: 2000 })],
    [3, 0xac, 0x0d, 0xa0, 0x0f, 0xd2, 0x04, 0, 0, 0xd0, 0x07, 0, 0],
  );
  assert.equal(encodePad({ state: "nonsense", speed: 0, target: 0, today: 0, goal: 0 })[0], 0);
});

test("the watch's report of a pad it holds itself", () => {
  const view = new DataView(new ArrayBuffer(20));
  assert.deepEqual(parseLive(view), { state: "off", speed: 0, target: 0, maxSpeed: 0, walk: null });
  view.setUint8(0, 3);
  view.setUint16(1, 3400, true);
  view.setUint16(3, 3500, true);
  view.setUint16(5, 6000, true);
  view.setUint32(7, 1797254331, true);
  view.setUint16(11, 754, true);
  view.setUint16(13, 712, true);
  view.setUint16(15, 980, true);
  view.setUint16(17, 41, true);
  assert.deepEqual(parseLive(view), {
    state: "running",
    speed: 3400,
    target: 3500,
    maxSpeed: 6000,
    walk: { start: 1797254331000, seconds: 754, distance: 712, steps: 980, kcal: 41, heartRate: null },
  });
  view.setUint8(19, 97);
  assert.equal(parseLive(view).walk.heartRate, 97);
  assert.equal(parseLive(new DataView(new ArrayBuffer(13))), null);
});

test("commands for a pad the watch holds", () => {
  assert.deepEqual([...encodeCommand("stop", 3500)], [2, 0, 0]);
  assert.deepEqual([...encodeCommand("start", 3500)], [8, 0, 0]);
  assert.deepEqual([...encodeCommand("pause", 3500)], [9, 0, 0]);
  assert.deepEqual([...encodeCommand("speed", 3500)], [7, 0xac, 0x0d]);
  assert.equal(encodeCommand("mute"), null);
});
