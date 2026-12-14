import test from "node:test";
import assert from "node:assert/strict";
import { command, buzzer, parseStatus, clampSpeed, HEARTBEAT } from "./protocol.js";

const hex = (s) => Uint8Array.from(s.match(/../g), (b) => parseInt(b, 16));
const toHex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

// Captured from the pad on 2026-12-14, belt stopped. The text the pad carries
// in the longer frame (which may identify the unit) is replaced with zeros.
const IDLE_66 = hex(
  "663500000000000000000000000000000000000000000000002500177000050a303030303030303030303030303030300000007843",
);
const IDLE_67 = hex(
  "674100000000000000000000000000000000000000000000002500177000050a000000000000000000000000000000050000000000000000000000000000000943",
);

// Verbatim from KeiranY/PitPat-WebBT treadmill.js (Unlicense), used as the oracle.
function referencePacket(type, speed = 1000) {
  let arr = new Uint8Array(23);
  arr[0] = 0x6a;
  arr[1] = 0x17;
  arr[6] = (speed >> 8) & 0xff;
  arr[7] = speed & 0xff;
  arr[8] = type === "set_speed" ? 5 : 1;
  arr[9] = 0;
  arr[10] = 80;
  arr[11] = 0;
  let cmd = type === "pause" ? 2 : type === "stop" ? 0 : 4;
  arr[12] = cmd & 0xf7;
  let userId = 58965456623n;
  for (let i = 0; i < 8; ++i) {
    arr[13 + i] = Number((userId >> BigInt(56 - i * 8)) & 0xffn);
  }
  let checksum = 0;
  for (let i = 1; i <= 20; ++i) checksum ^= arr[i];
  arr[21] = checksum;
  arr[22] = 0x43;
  return arr;
}

test("commands match the reference implementation byte for byte", () => {
  const kinds = { start: "start", speed: "set_speed", pause: "pause", stop: "stop" };
  for (const [kind, refKind] of Object.entries(kinds)) {
    for (let speed = 1000; speed <= 6000; speed += 100) {
      assert.equal(toHex(command(kind, speed)), toHex(referencePacket(refKind, speed)), `${kind} ${speed}`);
    }
  }
});

test("heartbeat carries a valid checksum", () => {
  assert.equal(HEARTBEAT[1] ^ HEARTBEAT[2], HEARTBEAT[3]);
});

test("parses both idle frame types captured from the pad", () => {
  for (const [frame, buzzerState] of [[IDLE_66, null], [IDLE_67, true]]) {
    assert.deepEqual(parseStatus(frame), {
      speed: 0,
      distance: 0,
      steps: 0,
      kcal: 0,
      seconds: 0,
      state: "stopped",
      imperial: false,
      buzzer: buzzerState,
      maxSpeed: 6000,
    });
  }
});

test("parses a running frame", () => {
  const frame = IDLE_67.slice();
  const view = new DataView(frame.buffer);
  view.setUint16(3, 3500);
  view.setUint32(7, 1234);
  view.setUint32(14, 1600);
  view.setUint16(18, 57);
  view.setUint32(20, 754_000);
  frame[26] = 0x08;
  let x = 0;
  for (let i = 1; i <= frame.length - 3; i++) x ^= frame[i];
  frame[frame.length - 2] = x;
  assert.deepEqual(parseStatus(frame), {
    speed: 3500,
    distance: 1234,
    steps: 1600,
    kcal: 57,
    seconds: 754,
    state: "running",
    imperial: false,
    buzzer: true,
    maxSpeed: 6000,
  });
});

test("rejects truncated and corrupted frames", () => {
  assert.equal(parseStatus(IDLE_66.slice(0, 20)), null);
  const corrupt = IDLE_66.slice();
  corrupt[4] ^= 0xff;
  assert.equal(parseStatus(corrupt), null);
});

test("clamps speed to the pad's range in 0.1 steps", () => {
  assert.equal(clampSpeed(200), 1000);
  assert.equal(clampSpeed(3449), 3400);
  assert.equal(clampSpeed(9000, 6000), 6000);
});

test("the weight byte follows the profile and stays in range", () => {
  assert.equal(command("start", 2000, 72.4)[10], 72);
  assert.equal(command("start", 2000, 400)[10], 255);
  const packet = command("start", 2000, 72);
  let x = 0;
  for (let i = 1; i <= 20; i++) x ^= packet[i];
  assert.equal(packet[21], x);
});

test("buzzer packets match what the pad accepted, and its reply parses as muted", () => {
  assert.equal(toHex(buzzer(false)), "6a17f1000000000000000000100000000000000001f743");
  assert.equal(buzzer(true)[12], 0);
  // Captured from the pad on 2026-12-14, right after buzzer(false).
  const muted = hex(
    "674100000000000000000400000000000000000000000000262500177000050a000000000000000000000000000000040000000000000000000000000000002a43",
  );
  assert.equal(parseStatus(muted).buzzer, false);
  assert.equal(parseStatus(muted).distance, 4);
});
