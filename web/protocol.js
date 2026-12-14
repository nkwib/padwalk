// PitPat-T01 BLE protocol (service fba0). Speeds are in thousandths of the
// pad's unit, so 3500 is 3.5 km/h. Packet layout follows KeiranY/PitPat-WebBT.

export const SERVICE = 0xfba0;
export const WRITE_CHAR = 0xfba1;
export const NOTIFY_CHAR = 0xfba2;

export const MIN_SPEED = 1000;
export const DEFAULT_MAX_SPEED = 6000;

const END = 0x43;
const USER_ID = 58965456623n;
const DEFAULT_WEIGHT_KG = 80;

const COMMANDS = {
  start: { mode: 1, action: 4 },
  speed: { mode: 5, action: 4 },
  pause: { mode: 1, action: 2 },
  stop: { mode: 1, action: 0 },
};

const STATES = { 0x18: "starting", 0x08: "running", 0x10: "paused" };

function xor(bytes, from, to) {
  let x = 0;
  for (let i = from; i <= to; i++) x ^= bytes[i];
  return x;
}

export const HEARTBEAT = Uint8Array.of(0x6a, 0x05, 0xfd, 0xf8, END);

export function command(kind, speed = MIN_SPEED, weightKg = DEFAULT_WEIGHT_KG) {
  const { mode, action } = COMMANDS[kind];
  const packet = new Uint8Array(23);
  const view = new DataView(packet.buffer);
  packet[0] = 0x6a;
  packet[1] = packet.length;
  view.setUint16(6, speed);
  packet[8] = mode;
  packet[10] = Math.min(255, Math.max(1, Math.round(weightKg)));
  packet[12] = action;
  view.setBigUint64(13, USER_ID);
  packet[21] = xor(packet, 1, 20);
  packet[22] = END;
  return packet;
}

// Recovered from the official app (via hdxsfbr/walkingpad) and confirmed on the
// pad: it clears bit 0 of byte 47 in the long status frame. The action bits are
// zero, the same as a stop command, so only send it while the belt is stopped.
export function buzzer(on) {
  const packet = new Uint8Array(23);
  packet[0] = 0x6a;
  packet[1] = packet.length;
  packet[2] = 0xf1;
  packet[12] = on ? 0x00 : 0x10;
  packet[20] = 0x01;
  packet[21] = xor(packet, 1, 20);
  packet[22] = END;
  return packet;
}

export function parseStatus(bytes) {
  const n = bytes.length;
  if (n < 31 || bytes[1] !== n || bytes[n - 1] !== END) return null;
  if (xor(bytes, 1, n - 3) !== bytes[n - 2]) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, n);
  const flags = bytes[26];
  const reportedMax = view.getUint16(27);
  return {
    speed: view.getUint16(3),
    distance: view.getUint32(7),
    steps: view.getUint32(14),
    kcal: view.getUint16(18),
    seconds: Math.round(view.getUint32(20) / 1000),
    state: STATES[flags & 0x18] ?? "stopped",
    imperial: (flags & 0x80) !== 0,
    buzzer: bytes[0] === 0x67 && n === 65 ? (bytes[47] & 1) !== 0 : null,
    maxSpeed: reportedMax >= MIN_SPEED && reportedMax <= 8000 ? reportedMax : DEFAULT_MAX_SPEED,
  };
}

export function clampSpeed(speed, max = DEFAULT_MAX_SPEED) {
  return Math.min(max, Math.max(MIN_SPEED, Math.round(speed / 100) * 100));
}
