import {
  SERVICE,
  WRITE_CHAR,
  NOTIFY_CHAR,
  HEARTBEAT,
  DEFAULT_MAX_SPEED,
  command,
  buzzer,
  parseStatus,
  clampSpeed,
} from "./protocol.js";
import {
  MIN_WALK_SECONDS,
  bmi,
  openRun,
  advance,
  toRecord,
  isRecord,
  summarize,
  daily,
  checkpoint,
  resumeRun,
  TAPS_NEEDED,
  TAP_RESET_MS,
  tapStride,
  sense,
  readBackup,
} from "./stats.js";
import * as wrist from "./watch.js";
import { merge, readCopy } from "./sync.js";
import { DEFAULT_GOAL_KM, ROUTES, tour, week, badges } from "./game.js";
import { createExpeditionView } from "./expedition-view.js";

const $ = (id) => document.getElementById(id);

const STATE_TEXT = { stopped: "Stopped", starting: "Starting", running: "Walking", paused: "Paused" };
const PRIMARY = {
  stopped: { text: "Start walking", kind: "start" },
  paused: { text: "Resume", kind: "start" },
  running: { text: "Pause", kind: "pause" },
  starting: { text: "Starting", kind: null },
};
const PRESETS = [2000, 3000, 4000, 5000];
const STALE_MS = 4000;
const STEP_LABEL = {
  pad: "Counted by the pad",
  watch: "Counted by your watch",
  motion: "From your wrist motion",
  stride: "From your stride",
  height: "Estimated from height",
};
const KCAL_HINT = {
  heart: "Kilocalories are worked out from your heart rate.",
  weight: (kg) => `Kilocalories are estimated from speed for ${kg} kg and include what you burn at rest.`,
  pad: "Kilocalories come from the pad. Add your weight in Settings for a personal estimate.",
};
const TABS = ["walk", "expedition", "progress", "history"];
const ACCEL_WINDOW = 8 * wrist.ACCEL_HZ;
const CHART_DAYS = 14;

const sharing = { state: "starting", at: 0, busy: false, again: false, timer: 0 };
const SHARED = { "pad.profile": "profileAt", "pad.expedition": "expeditionAt" };
const store = {
  read(key, fallback) {
    try {
      return JSON.parse(localStorage.getItem(key)) ?? fallback;
    } catch {
      return fallback;
    }
  },
  // Settings and the expedition are shared between devices: a change to one is
  // timed, so the latest change wins everywhere, and sent off.
  write(key, value) {
    const text = JSON.stringify(value);
    const field = SHARED[key];
    // Spots passed on an expedition are progress, not a decision: they do not count as a change.
    const core = (json) => JSON.stringify({ ...JSON.parse(json ?? "null"), seen: 0 });
    const changed = field && core(text) !== core(localStorage.getItem(key));
    localStorage.setItem(key, text);
    if (changed) {
      // Never earlier than the change it replaces, whatever this device's clock says.
      const stamps = this.read("pad.stamps", {});
      localStorage.setItem("pad.stamps", JSON.stringify({ ...stamps, [field]: Math.max(Date.now(), (stamps[field] ?? 0) + 1) }));
      syncSoon();
    }
  },
  // Takes a value another device changed, keeping the time of that change.
  adopt(key, value, at) {
    localStorage.setItem(key, JSON.stringify(value));
    localStorage.setItem("pad.stamps", JSON.stringify({ ...this.read("pad.stamps", {}), [SHARED[key]]: at }));
  },
};

let profile = store.read("pad.profile", {});
let walks = store.read("pad.walks", []).filter(isRecord);

const pad = {
  link: "off",
  device: null,
  writer: null,
  status: null,
  lastFrameAt: 0,
  target: 2000,
  pending: null,
  writing: false,
  run: null,
  buzzer: null,
  targetOwed: false,
};

// The watch (or any Bluetooth heart-rate sensor). Readings carry their time so
// a stalled link stops counting.
const watch = {
  link: "off",
  device: null,
  heartRate: null,
  heartRateAt: 0,
  steps: null,
  stepsAt: 0,
  temperature: null,
  temperatureAt: 0,
  // Strength of recent wrist acceleration, newest last, for reading cadence.
  motion: [],
  motionAt: 0,
  last: null,
  // Remote control: the watch's view of the pad, and its last button press.
  display: null,
  shown: "",
  writing: false,
  press: null,
  // When the watch holds the pad itself: what it reports, the walk it is
  // recording (kept after it ends, as the last walk), and where commands go.
  relay: null,
  walk: null,
  walkSavedAt: 0,
  command: null,
  kept: null,
};

// The watch takes one Bluetooth request at a time. A failed one is dropped:
// a lost link is reported by the disconnect handler.
let wristBusy = Promise.resolve();
const wristDo = (job) => (wristBusy = wristBusy.then(job).catch(() => {}));

function watchNow(now) {
  const fresh = (at) => watch.link === "on" && now - at < wrist.FRESH_MS;
  return {
    heartRate: fresh(watch.heartRateAt) ? watch.heartRate : null,
    // Steps only arrive when one is taken, so the link being up is enough.
    steps: watch.link === "on" ? watch.steps : null,
    cadence: watch.link === "on" && now - watch.motionAt < 2000 ? wrist.cadenceFrom(watch.motion) : null,
  };
}

const expedition = createExpeditionView({
  store,
  // A walk too short to be saved yet still moves the dot.
  walks: () => {
    if (pad.run && !pad.run.closed && pad.run.seconds < MIN_WALK_SECONDS) return [pad.run, ...walks];
    const relayed = relayedWalk();
    return relayed ? [relayed, ...walks.filter((w) => w.start !== relayed.start)] : walks;
  },
  activeStart: () => (pad.run && !pad.run.closed ? pad.run.start : (relayedWalk()?.start ?? null)),
  announce: (text) => ($("cheer").textContent = text),
});

function log(line) {
  const el = $("log");
  const stamp = new Date().toLocaleTimeString();
  el.textContent = `${stamp}  ${line}\n${el.textContent}`.slice(0, 6000);
}

const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const kmh = (speed) => (speed / 1000).toFixed(1);
const km = (metres) => (metres / 1000).toFixed(2);
const count = (n) => Math.round(n).toLocaleString();
const averageSpeed = (w) => (w.seconds ? (w.distance / w.seconds) * 3600 : 0);
const clock = (s) => {
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
};
const span = (s) => {
  const minutes = Math.round(s / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
};

const shortDate = (time) => new Date(time).toLocaleDateString(undefined, { day: "numeric", month: "short" });

function goalMetres() {
  return (profile.goalKm > 0 ? profile.goalKm : DEFAULT_GOAL_KM) * 1000;
}

function maxSpeed() {
  return belt()?.maxSpeed || DEFAULT_MAX_SPEED;
}

function live() {
  return pad.link === "on" && pad.status !== null && Date.now() - pad.lastFrameAt < STALE_MS;
}

// The pad takes one Bluetooth link. When the watch holds it, the dashboard
// follows and steers the walk through the watch.
function relayed() {
  return pad.link === "off" && watch.link === "on" && watch.relay !== null && watch.relay.state !== "off";
}

// What the belt is doing, from the pad or through the watch, or null when nobody says.
function belt() {
  return live() ? pad.status : relayed() ? watch.relay : null;
}

// The walk the watch is recording right now, as a record, or null.
function relayedWalk() {
  return relayed() && watch.relay.walk ? watch.walk : null;
}

function render() {
  const watchUrl = webAddress(profile.watchUrl ?? "");
  $("watchLink").hidden = !watchUrl;
  if (watchUrl) $("watchLink").href = watchUrl;
  const s = belt();
  const state = s ? s.state : "stopped";
  const unit = s?.imperial ? "mph" : "km/h";
  document.body.dataset.state = state;

  const linkText = (link, device) =>
    link === "on" ? (device.name ?? "Connected") : link === "connecting" ? "Connecting" : "Not connected";
  $("linkText").textContent = relayed() ? "Through the watch" : linkText(pad.link, pad.device);
  $("watchText").textContent = linkText(watch.link, watch.device);
  $("padDevice").dataset.link = relayed() ? "on" : pad.link;
  $("watchDevice").dataset.link = watch.link;
  $("connect").textContent = pad.link === "off" ? "Connect" : "Disconnect";
  $("connectWatch").textContent = watch.link === "off" ? "Connect" : "Disconnect";

  $("speed").textContent = kmh(s ? s.speed : 0);
  $("unit").textContent = unit;
  $("state").textContent = s ? STATE_TEXT[state] : pad.link === "on" ? "No signal" : "Stopped";

  $("slider").max = maxSpeed() / 1000;
  $("slider").value = pad.target / 1000;
  $("targetText").textContent = `${kmh(pad.target)} ${unit}`;

  const primary = PRIMARY[state];
  $("primary").textContent = primary.text;
  $("primary").disabled = !s || primary.kind === null;
  $("stop").disabled = !(pad.link === "on" || relayed()) || (s !== null && state === "stopped");

  $("buzzer").textContent = pad.buzzer === false ? "Unmute beeps" : "Mute beeps";
  $("buzzer").disabled = !live() || pad.buzzer === null || state !== "stopped";

  renderWalk();
  showOnWatch(state);
  keepAwake(s !== null && state !== "stopped");
}

// Tells the watch what the pad is doing. One write at a time: the newest state
// goes out when the previous write has finished.
async function showOnWatch(state) {
  if (!watch.display || watch.writing) return;
  const goal = goalMetres();
  const bytes = wrist.encodePad({
    state: live() ? state : "off",
    speed: live() ? pad.status.speed : 0,
    target: pad.target,
    // Not the walk the watch is recording itself: it adds that one on its own.
    today: week(walks.filter((w) => w.start !== relayedWalk()?.start), goal, Date.now()).at(-1).distance,
    goal,
  });
  const key = bytes.join();
  if (key === watch.shown) return;
  watch.writing = true;
  const display = watch.display;
  await wristDo(async () => {
    await display.writeValueWithResponse(bytes);
    watch.shown = key;
  });
  watch.writing = false;
}

const REMOTE = {
  primary: primaryAction,
  stop: () => queue("stop"),
  faster: () => setTarget(pad.target + 100),
  slower: () => setTarget(pad.target - 100),
  // Sent repeatedly while plus or minus is held on the watch: to the next half km/h.
  fasterHalf: () => setTarget(Math.floor(pad.target / 500) * 500 + 500),
  slowerHalf: () => setTarget(Math.ceil(pad.target / 500) * 500 - 500),
};

// The screen must stay on during a walk: a phone suspends the page, and with
// it the Bluetooth link, when the screen locks.
let awake = null;
let wantAwake = false;
async function keepAwake(want) {
  wantAwake = want;
  if (!navigator.wakeLock || document.visibilityState !== "visible") return;
  if (want && !awake) {
    try {
      const lock = await navigator.wakeLock.request("screen");
      lock.addEventListener("release", () => (awake = awake === lock ? null : awake));
      if (awake || !wantAwake) lock.release();
      else awake = lock;
    } catch {
      // Refused (battery saver, for one): the walk still works with the screen kept on by hand.
    }
  } else if (!want && awake) {
    awake.release();
    awake = null;
  }
}
document.addEventListener("visibilitychange", () => keepAwake(wantAwake));

function renderWalk() {
  const viaWatch = relayed() && watch.walk !== null;
  const w = viaWatch ? watch.walk : toRecord(pad.run ?? openRun(0), profile);
  $("walkHeading").textContent = (viaWatch ? !watch.relay.walk : pad.run?.closed) ? "Last walk" : "This walk";
  $("time").textContent = clock(w.seconds);
  $("distance").textContent = km(w.distance);
  $("stepCount").textContent = count(w.steps);
  $("stepsLabel").textContent = STEP_LABEL[w.stepSource];
  const heart = watchNow(Date.now()).heartRate;
  $("heartRate").textContent = heart ?? "–";
  $("heartAverage").textContent = w.heartRate ?? "–";
  const warm = watch.link === "on" && Date.now() - watch.temperatureAt < 3 * wrist.FRESH_MS;
  $("temperature").textContent = warm ? watch.temperature.toFixed(1) : "–";
  $("kcal").textContent = count(w.kcal);
  $("average").textContent = kmh(averageSpeed(w));
  $("top").textContent = kmh(w.topSpeed);
  $("cadence").textContent = count(w.seconds ? (w.steps / w.seconds) * 60 : 0);
  $("stride").textContent = count(w.steps ? (w.distance / w.steps) * 100 : 0);
  const hint = KCAL_HINT[w.kcalSource];
  $("profileHint").textContent = typeof hint === "function" ? hint(profile.weightKg) : hint;
}

// A table row of plain text cells. Walks can come from a file or another
// device, so nothing from them is ever written as markup.
function row(cells) {
  const tr = document.createElement("tr");
  for (const text of cells) tr.append(Object.assign(document.createElement("td"), { textContent: text }));
  return tr;
}

function renderHistory() {
  const now = Date.now();
  const sums = summarize(walks, now);
  $("totals").replaceChildren(
    ...[
      ["Today", sums.today],
      ["Last 7 days", sums.week],
      ["All time", sums.all],
    ].map(([label, t]) => {
      const tr = row([t.walks, span(t.seconds), km(t.distance), count(t.steps), count(t.kcal)]);
      const head = document.createElement("th");
      head.scope = "row";
      head.textContent = label;
      tr.prepend(head);
      return tr;
    }),
  );

  $("walks").replaceChildren(
    ...walks.map((w) => {
      const started = new Date(w.start);
      const when = `${started.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}, ${started.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
      const steps = `${w.stepsEstimated ? "≈ " : ""}${count(w.steps)}`;
      const tr = row([when, clock(w.seconds), km(w.distance), kmh(averageSpeed(w)), kmh(w.topSpeed), steps, count(w.kcal), w.heartRate ?? "", ""]);
      const remove = document.createElement("button");
      remove.textContent = "Delete";
      remove.setAttribute("aria-label", `Delete walk from ${when}`);
      remove.addEventListener("click", () => {
        if (!confirm(`Delete the walk from ${when}?`)) return;
        // Remembered, so the walk is not brought back by a device that still has it.
        store.write("pad.deleted", [...store.read("pad.deleted", []), w.start]);
        saveWalks(walks.filter((x) => x.start !== w.start));
      });
      tr.lastElementChild.append(remove);
      return tr;
    }),
  );
  $("emptyHint").hidden = walks.length > 0;

  renderChart(daily(walks, CHART_DAYS, now), goalMetres());
  renderGame(now);
  expedition.render();
}

function item(className, ...children) {
  const li = document.createElement("li");
  li.className = className;
  li.append(...children);
  return li;
}

function part(tag, text) {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}

let cheered = null;
function renderGame(now) {
  const goal = goalMetres();
  const days = week(walks, goal, now);
  const today = days.at(-1);
  $("todayKm").textContent = km(today.distance);
  $("goalText").textContent = today.met
    ? `of ${goal / 1000} km, goal met`
    : `of ${goal / 1000} km, ${km(goal - today.distance)} to go`;
  $("goalFill").style.width = `${Math.min(100, (today.distance / goal) * 100)}%`;
  $("weekText").textContent = `Goal met on ${days.filter((d) => d.met).length} of the last 7 days`;
  $("week").replaceChildren(
    ...days.map((d) => {
      const name = new Date(d.day).toLocaleDateString(undefined, { weekday: "short" });
      const li = item(d.met ? "met" : "", d.met ? `${name} ✓` : name);
      li.title = `${km(d.distance)} km`;
      return li;
    }),
  );

  const t = tour(walks);
  const stop = t.stops[t.index]?.route;
  $("tourText").textContent = stop ? `Stop ${t.index + 1} of ${ROUTES.length}` : `All ${ROUTES.length} stops walked`;
  $("stopName").textContent = stop ? stop.name : "Tour complete";
  $("stopPath").textContent = stop ? `${stop.city}. ${stop.path}.` : "Every famous walk on the list is behind you.";
  $("stopFill").style.width = stop ? `${(t.into / stop.metres) * 100}%` : "100%";
  $("stopText").textContent = stop ? `${km(t.into)} of ${km(stop.metres)} km, ${km(stop.metres - t.into)} to go` : "";
  $("stops").replaceChildren(
    ...t.stops.map(({ route, completedAt }, i) => {
      const status = completedAt ? `walked ${shortDate(completedAt)}` : i === t.index ? "you are here" : "";
      const row = document.createElement("div");
      row.append(part("span", `${route.name}, ${route.city}`), part("span", `${km(route.metres)} km ${status}`.trim()));
      return item(completedAt ? "done" : i === t.index ? "here" : "", row);
    }),
  );

  $("badges").replaceChildren(
    ...badges(walks, goal).map((b) =>
      item(b.earnedAt ? "earned" : "", b.name, part("small", b.earnedAt ? `Earned ${shortDate(b.earnedAt)}` : b.detail)),
    ),
  );

  if (cheered && t.index > cheered.stops) {
    const done = t.stops[t.index - 1].route;
    $("cheer").textContent = stop
      ? `${done.name} walked. Next stop: ${stop.name}, ${stop.city}.`
      : `${done.name} walked. That was the last stop of the tour.`;
  } else if (cheered && today.met && !cheered.met) {
    $("cheer").textContent = "Daily goal met.";
  }
  cheered = { stops: t.index, met: today.met };
}

function renderChart(days, goal) {
  const width = 832;
  const base = 150;
  const top = 16;
  const slot = width / days.length;
  const barWidth = 30;
  const peak = Math.max(0.5, Math.ceil(Math.max(goal / 1000, ...days.map((d) => d.distance / 1000)) * 2) / 2);
  const goalY = base - (goal / 1000 / peak) * (base - top);
  const describe = (d, label) => `${label}: ${km(d.distance)} km in ${span(d.seconds)}`;
  const dayLabel = (d) =>
    new Date(d.day).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });

  const marks = days.map((d, i) => {
    const date = new Date(d.day);
    const x = i * slot + (slot - barWidth) / 2;
    const h = (d.distance / 1000 / peak) * (base - top);
    const r = Math.min(4, h / 2);
    const y = base - h;
    const bar = h
      ? `<path class="bar" d="M${x},${base}V${y + r}Q${x},${y} ${x + r},${y}H${x + barWidth - r}Q${x + barWidth},${y} ${x + barWidth},${y + r}V${base}Z"/>`
      : "";
    const mid = i * slot + slot / 2;
    return `<g class="day" data-i="${i}"><rect x="${i * slot}" y="0" width="${slot}" height="190" fill="transparent"/>${bar}<text x="${mid}" y="168" text-anchor="middle">${date.toLocaleDateString(undefined, { weekday: "short" })}</text><text x="${mid}" y="184" text-anchor="middle">${date.getDate()}</text></g>`;
  });
  $("chart").innerHTML =
    `<line class="grid" x1="0" x2="${width}" y1="${top}" y2="${top}" stroke-dasharray="2 4"/><text x="0" y="${top - 5}">${peak} km</text><line class="grid" x1="0" x2="${width}" y1="${base}" y2="${base}"/><line class="goal" x1="0" x2="${width}" y1="${goalY}" y2="${goalY}"/><text x="${width}" y="${goalY - 5}" text-anchor="end">goal ${goal / 1000} km</text>` +
    marks.join("");

  const today = describe(days.at(-1), "Today");
  $("chartReadout").textContent = today;
  for (const g of $("chart").querySelectorAll(".day")) {
    const d = days[g.dataset.i];
    g.addEventListener("mouseenter", () => ($("chartReadout").textContent = describe(d, dayLabel(d))));
    g.addEventListener("mouseleave", () => ($("chartReadout").textContent = today));
  }
}

function saveWalks(next) {
  walks = next.sort((a, b) => b.start - a.start);
  store.write("pad.walks", walks);
  renderHistory();
  syncSoon();
}

// Sharing with the storage service that hosts the page, when there is one.
// "off" means this address has no such service (the page opened from a plain
// file server): everything then stays in this browser, as before.

function localCopy() {
  const stamps = store.read("pad.stamps", {});
  return readCopy({
    walks,
    deleted: store.read("pad.deleted", []),
    profile: Object.keys(profile).length ? profile : null,
    profileAt: stamps.profileAt,
    expedition: store.read("pad.expedition", null),
    expeditionAt: stamps.expeditionAt,
  });
}

function adopt(theirs) {
  const mine = localCopy();
  const next = merge(mine, theirs);
  const differs = (a, b) => JSON.stringify(a) !== JSON.stringify(b);
  const walked = differs(next.walks, mine.walks);
  const set = differs(next.profile, mine.profile);
  const moved = differs(next.expedition, mine.expedition);
  if (walked) {
    walks = next.walks.filter(isRecord);
    localStorage.setItem("pad.walks", JSON.stringify(walks));
  }
  localStorage.setItem("pad.deleted", JSON.stringify(next.deleted));
  store.adopt("pad.profile", next.profile ?? {}, next.profileAt);
  store.adopt("pad.expedition", next.expedition, next.expeditionAt);
  if (set) profile = next.profile ?? {};
  if (moved) expedition.reload();
  if (walked || set) {
    render();
    renderHistory();
  }
}

async function syncNow() {
  if (sharing.state === "off") return;
  if (sharing.busy) {
    sharing.again = true;
    return;
  }
  sharing.busy = true;
  try {
    // Nothing is sent until the address has said it is a storage service: a
    // plain host of these files (a static site) must never be handed the data.
    // (Out of reach is not an answer: the question is asked again next time.)
    if (!sharing.found) {
      const answer = await fetch("api/sync");
      const said = answer.ok ? await answer.json().catch(() => null) : null;
      if (said?.storage !== "padwalk") {
        sharing.state = answer.status >= 500 ? "failed" : "off";
        return;
      }
      sharing.found = true;
    }
    const res = await fetch("api/sync", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(localCopy()),
    });
    const theirs = res.ok ? readCopy(await res.json()) : null;
    if (theirs) {
      adopt(theirs);
      sharing.state = "on";
      sharing.at = Date.now();
    } else {
      // A server that does not know the call is a plain file server.
      sharing.state = [404, 405, 501].includes(res.status) ? "off" : "failed";
    }
  } catch {
    sharing.state = "failed";
  }
  finally {
    sharing.busy = false;
    renderSharing();
  }
  if (sharing.again) {
    sharing.again = false;
    syncSoon();
  }
}

function syncSoon() {
  clearTimeout(sharing.timer);
  sharing.timer = setTimeout(syncNow, 1500);
}

function renderSharing() {
  $("storeDevice").dataset.link = { on: "on", failed: "connecting" }[sharing.state] ?? "off";
  $("syncText").textContent = {
    starting: "Checking",
    off: "This device only",
    failed: "Server unreachable, kept on this device",
    on: `Shared, synced ${new Date(sharing.at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}`,
  }[sharing.state];
}

let historyShownAt = 0;
function saveRun() {
  const record = toRecord(pad.run, profile);
  walks = walks.filter((w) => w.start !== record.start);
  if (record.seconds >= MIN_WALK_SECONDS) walks.unshift(record);
  store.write("pad.walks", walks);
  if (pad.run.closed) syncSoon();
  if (pad.run.closed || Date.now() - historyShownAt > 5000) {
    historyShownAt = Date.now();
    renderHistory();
  } else {
    expedition.render();
  }
}

function track(prev, cur, now, sinceLast) {
  const moving = cur.state !== "stopped";
  const open = pad.run && !pad.run.closed;
  if (!open && !moving) return;
  const walked = cur.state === "running" ? Math.min(5, sinceLast / 1000) : 0;
  const resumed = open ? null : resumeRun(store.read("pad.run", null), cur, now);
  if (resumed) {
    pad.run = resumed;
    log("continuing the walk from before the reconnect");
  } else {
    pad.run = advance(open ? pad.run : openRun(now), prev, cur, walked, now);
  }
  const sensed = watchNow(now);
  pad.run = sense(pad.run, watch.last ?? { steps: null, heartRate: null }, sensed, resumed ? 0 : walked);
  watch.last = sensed;
  pad.run.closed = !moving;
  store.write("pad.run", moving ? checkpoint(pad.run, cur) : null);
  saveRun();
}

function closeRun() {
  if (!pad.run || pad.run.closed) return;
  pad.run.closed = true;
  saveRun();
}

const STEADY_MS = 4000;
const URGENCY = { stop: 2, pause: 1 };

// Sends a command to the pad through the watch that holds it.
function steer(kind) {
  const bytes = wrist.encodeCommand(kind, pad.target);
  const to = watch.command;
  if (bytes && to) wristDo(() => to.writeValueWithResponse(bytes));
}

// The watch's report while it holds the pad. Its walk is shown as it grows and
// kept among the walks; when it ends, the watch's own record replaces it.
function onLive(view) {
  const next = wrist.parseLive(view);
  if (!next) return;
  const before = watch.relay;
  watch.relay = next;
  // The target is the watch's. One set here reaches it as a command and comes back.
  if (next.state !== "off" && next.target !== before?.target) pad.target = next.target;
  const walk = next.walk;
  if (walk) {
    const topSpeed = Math.max(watch.walk?.start === walk.start ? watch.walk.topSpeed : 0, next.speed);
    watch.walk = {
      start: walk.start,
      // Never later than the end in the watch's own record, which must win when copies are merged.
      end: walk.start + walk.seconds * 1000,
      seconds: walk.seconds,
      distance: walk.distance,
      steps: walk.steps,
      stepsEstimated: false,
      stepSource: "watch",
      heartRate: walk.heartRate,
      maxHeartRate: null,
      kcal: walk.kcal,
      kcalSource: "pad",
      topSpeed,
      recordedBy: "watch",
    };
    const now = Date.now();
    const gone = store.read("pad.deleted", []).includes(walk.start);
    if (walk.seconds >= MIN_WALK_SECONDS && !gone && now - watch.walkSavedAt > 5000) {
      watch.walkSavedAt = now;
      walks = [watch.walk, ...walks.filter((w) => w.start !== walk.start)];
      store.write("pad.walks", walks);
      renderHistory();
    }
  }
  if (before?.walk && before.walk.start !== walk?.start) wristDo(collectWalks);
  render();
}

// Takes in the walks the watch recorded itself. Its record of a walk replaces
// the copy built here while following along.
async function collectWalks() {
  if (!watch.kept) return;
  const gone = new Set(store.read("pad.deleted", []));
  const have = new Map(walks.map((w) => [w.start, w]));
  const same = (a, b) => a && a.end === b.end && a.distance === b.distance && a.topSpeed === b.topSpeed;
  const fresh = (await wrist.readWalks(watch.kept)).filter(
    (w) => isRecord(w) && !gone.has(w.start) && !same(have.get(w.start), w),
  );
  if (!fresh.length) return;
  const starts = new Set(fresh.map((w) => w.start));
  saveWalks([...fresh, ...walks.filter((w) => !starts.has(w.start))]);
  log(`took ${fresh.length} walk${fresh.length === 1 ? "" : "s"} recorded by the watch`);
}

function queue(kind, packet = command(kind, pad.target, profile.weightKg)) {
  if (relayed()) return steer(kind);
  if (pad.link !== "on") return;
  // The pad starts at a speed of its own: the target is sent once the belt runs.
  if (kind === "start") pad.targetOwed = true;
  if (kind === "stop") pad.targetOwed = false;
  if (kind !== "stop" && !live()) return;
  // One command waits at a time. Anything that halts the belt keeps its place:
  // a stop is never displaced, and a pause only by a stop.
  if ((URGENCY[kind] ?? 0) < (URGENCY[pad.pending?.kind] ?? 0)) return;
  pad.pending = { kind, packet };
  if (!live()) reply();
}

async function reply() {
  if (pad.writing || !pad.writer) return;
  const sending = pad.pending;
  pad.writing = true;
  try {
    await pad.writer.writeValueWithResponse(sending ? sending.packet : HEARTBEAT);
    if (sending) {
      log(`sent ${sending.kind} ${hex(sending.packet)}`);
      if (pad.pending === sending) pad.pending = null;
    }
  } catch (err) {
    log(`write failed: ${err.message}`);
  } finally {
    pad.writing = false;
    // A silent pad sends no frame to answer, so a waiting stop is pushed until it goes out.
    if (pad.pending && !live()) setTimeout(reply, 300);
  }
}

function onFrame(event) {
  if (pad.link === "off") return;
  const view = event.target.value;
  const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  const status = parseStatus(bytes);
  if (!status) {
    log(`unreadable frame ${hex(bytes)}`);
    return;
  }
  const before = pad.status;
  const now = Date.now();
  const sinceLast = now - pad.lastFrameAt;
  pad.status = status;
  pad.lastFrameAt = now;
  // Answered before anything else: recording and drawing can fail, the heartbeat and a waiting command must not.
  reply();
  if (before?.state !== status.state) log(`pad is ${status.state}`);
  if (pad.targetOwed && status.state === "running") {
    pad.targetOwed = false;
    if (status.speed !== pad.target) queue("speed");
  }
  followBelt(before, status, now);
  pad.buzzer = status.buzzer ?? pad.buzzer;
  pad.target = clampSpeed(pad.target, status.maxSpeed);
  track(before, status, now, sinceLast);
  render();
}

// The target is what plus, minus and resume start from, so it has to follow a
// speed set somewhere else (the pad's own remote). A belt that has held one
// speed for a few seconds with nothing waiting to be sent is where it means to be.
function followBelt(before, status, now) {
  if (status.state !== "running") {
    pad.steadySince = 0;
    return;
  }
  if (!before) pad.target = clampSpeed(status.speed, status.maxSpeed);
  if (before?.state !== "running" || before.speed !== status.speed || pad.pending) pad.steadySince = now;
  if (now - pad.steadySince >= STEADY_MS && status.speed !== pad.target) {
    log(`belt is at ${kmh(status.speed)} km/h, set elsewhere: target follows`);
    pad.target = clampSpeed(status.speed, status.maxSpeed);
  }
}

function onDisconnected() {
  const wasMoving = pad.status && pad.status.state !== "stopped";
  closeRun();
  pad.link = "off";
  pad.writer = null;
  pad.pending = null;
  pad.status = null;
  pad.buzzer = null;
  log("disconnected");
  $("notice").textContent = wasMoving
    ? "Connection lost while the belt was moving. Use the remote to stop it, or reconnect."
    : "";
  render();
}

async function connect() {
  if (!navigator.bluetooth) {
    $("notice").textContent = "This browser has no Web Bluetooth. Open the page in Chrome or Edge.";
    return;
  }
  $("notice").textContent = "";
  try {
    pad.device ??= await navigator.bluetooth.requestDevice({
      filters: [{ namePrefix: "PitPat" }, { services: [SERVICE] }],
      optionalServices: [SERVICE],
    });
  } catch (err) {
    if (err.name !== "NotFoundError") $("notice").textContent = `Could not pick a pad: ${err.message}`;
    return;
  }
  pad.link = "connecting";
  render();
  try {
    pad.device.removeEventListener("gattserverdisconnected", onDisconnected);
    pad.device.addEventListener("gattserverdisconnected", onDisconnected);
    const server = await pad.device.gatt.connect();
    const service = await server.getPrimaryService(SERVICE);
    pad.writer = await service.getCharacteristic(WRITE_CHAR);
    const notifier = await service.getCharacteristic(NOTIFY_CHAR);
    notifier.addEventListener("characteristicvaluechanged", onFrame);
    await notifier.startNotifications();
    pad.link = "on";
    log(`connected to ${pad.device.name}`);
  } catch (err) {
    pad.link = "off";
    pad.writer = null;
    pad.device.gatt.disconnect();
    $("notice").textContent =
      `Could not connect: ${err.message}. Close the PitPat app on your phone, since the pad accepts one connection at a time.`;
    log(`connect failed: ${err.message}`);
  }
  render();
}

function onWatchGone() {
  watch.link = "off";
  watch.heartRate = watch.steps = watch.temperature = watch.last = null;
  watch.motion = [];
  watch.display = watch.relay = watch.walk = watch.command = watch.kept = null;
  watch.shown = "";
  watch.press = null;
  log("watch disconnected");
  render();
}

async function connectWatch() {
  if (watch.link !== "off") {
    watch.device.gatt.disconnect();
    return;
  }
  if (!navigator.bluetooth) {
    $("notice").textContent = "This browser has no Web Bluetooth. Open the page in Chrome or Edge.";
    return;
  }
  try {
    watch.device ??= await navigator.bluetooth.requestDevice({
      filters: [{ services: [wrist.HEART_RATE_SERVICE] }],
      optionalServices: [wrist.SENSOR_SERVICE],
    });
  } catch (err) {
    if (err.name !== "NotFoundError") $("notice").textContent = `Could not pick a watch: ${err.message}`;
    return;
  }
  watch.link = "connecting";
  render();
  try {
    watch.device.removeEventListener("gattserverdisconnected", onWatchGone);
    watch.device.addEventListener("gattserverdisconnected", onWatchGone);
    const server = await watch.device.gatt.connect();
    const heart = await (await server.getPrimaryService(wrist.HEART_RATE_SERVICE)).getCharacteristic(wrist.HEART_RATE);
    heart.addEventListener("characteristicvaluechanged", (e) => {
      const bpm = wrist.parseHeartRate(e.target.value);
      if (!bpm) return;
      watch.heartRate = bpm;
      watch.heartRateAt = Date.now();
    });
    await heart.startNotifications();
    watch.link = "on";
    log(`watch connected: ${watch.device.name ?? "unnamed"}`);
    // A plain heart-rate strap stops here: it has no steps to offer.
    const sensors = await server.getPrimaryService(wrist.SENSOR_SERVICE).catch(() => null);
    if (sensors) {
      const steps = await sensors.getCharacteristic(wrist.STEPS);
      const onSteps = (view) => {
        const count = wrist.parseSteps(view);
        if (count === null) return;
        watch.steps = count;
        watch.stepsAt = Date.now();
      };
      steps.addEventListener("characteristicvaluechanged", (e) => onSteps(e.target.value));
      await steps.startNotifications();
      onSteps(await steps.readValue());
      log(`watch sensors:\n${await wrist.readSensorList(await sensors.getCharacteristic(wrist.SENSORS))}`);
      // Older builds of the watch app have no vitals characteristic.
      const vitals = await sensors.getCharacteristic(wrist.VITALS).catch(() => null);
      vitals?.addEventListener("characteristicvaluechanged", (e) => {
        const vital = wrist.parseVital(e.target.value);
        if (!vital) return;
        if (vital.type === wrist.BODY_TEMPERATURE) {
          watch.temperature = vital.values[0];
          watch.temperatureAt = Date.now();
        } else {
          log(`watch sensor ${vital.type}: ${vital.values.join(", ")}`);
        }
      });
      await vitals?.startNotifications();
      const accel = await sensors.getCharacteristic(wrist.ACCEL).catch(() => null);
      accel?.addEventListener("characteristicvaluechanged", (e) => {
        const batch = wrist.parseAccel(e.target.value);
        if (!batch) return;
        watch.motion.push(...batch.samples.map(([x, y, z]) => Math.hypot(x, y, z)));
        watch.motion.splice(0, watch.motion.length - ACCEL_WINDOW);
        watch.motionAt = Date.now();
      });
      await accel?.startNotifications();
      const remote = await sensors.getCharacteristic(wrist.REMOTE).catch(() => null);
      remote?.addEventListener("characteristicvaluechanged", (e) => {
        const press = wrist.parseRemote(e.target.value, watch.press);
        if (!press) return;
        watch.press = press.sequence;
        log(`watch button: ${press.command}`);
        REMOTE[press.command]();
      });
      await remote?.startNotifications();
      watch.kept = await sensors.getCharacteristic(wrist.WALKS).catch(() => null);
      await collectWalks();
      // Older builds of the watch app cannot be followed while they hold the pad.
      const report = await sensors.getCharacteristic(wrist.LIVE).catch(() => null);
      if (report) {
        report.addEventListener("characteristicvaluechanged", (e) => onLive(e.target.value));
        await report.startNotifications();
        onLive(await report.readValue());
        watch.command = await sensors.getCharacteristic(wrist.COMMAND).catch(() => null);
      }
      // Last, so that telling the watch about the pad never overlaps the reads above.
      watch.display = await sensors.getCharacteristic(wrist.PAD).catch(() => null);
      if (!watch.display) log("this watch app is too old for remote control: reinstall it");
    } else {
      log("this device shares heart rate only");
    }
  } catch (err) {
    watch.link = "off";
    watch.device.gatt.disconnect();
    $("notice").textContent = `Could not connect to the watch: ${err.message}. Open Padwalk on the watch and start sharing sensors.`;
    log(`watch connect failed: ${err.message}`);
  }
  render();
}
$("connectWatch").addEventListener("click", connectWatch);

function setTarget(speed) {
  pad.target = clampSpeed(speed, maxSpeed());
  if (relayed() || (live() && pad.status.state === "running")) queue("speed");
  render();
}

function primaryAction() {
  const state = belt()?.state;
  const kind = state && PRIMARY[state].kind;
  if (kind) queue(kind);
}

$("connect").addEventListener("click", () => {
  if (pad.link === "off") connect();
  else pad.device.gatt.disconnect();
});
$("primary").addEventListener("click", primaryAction);
$("stop").addEventListener("click", () => queue("stop"));
$("buzzer").addEventListener("click", () => {
  if (!live() || pad.status.state !== "stopped" || pad.buzzer === null) return;
  const on = pad.buzzer === false;
  queue(on ? "unmute" : "mute", buzzer(on));
});
$("slider").addEventListener("input", (e) => {
  pad.target = clampSpeed(e.target.value * 1000, maxSpeed());
  $("targetText").textContent = `${kmh(pad.target)} ${$("unit").textContent}`;
});
$("slider").addEventListener("change", (e) => setTarget(e.target.value * 1000));
$("slower").addEventListener("click", () => setTarget(pad.target - 100));
$("faster").addEventListener("click", () => setTarget(pad.target + 100));

for (const speed of PRESETS) {
  const button = document.createElement("button");
  button.textContent = kmh(speed);
  button.setAttribute("aria-label", `Set target to ${kmh(speed)}`);
  button.addEventListener("click", () => setTarget(speed));
  $("presets").append(button);
}

let taps = [];
function tap() {
  const status = pad.status;
  if (!live() || status.state !== "running" || Math.abs(status.speed - pad.target) > 100) {
    taps = [];
    $("tapText").textContent = "Walk at a steady speed first, then tap once for every footfall.";
    return;
  }
  const now = performance.now();
  if (taps.length && now - taps.at(-1) > TAP_RESET_MS) taps = [];
  taps.push(now);
  if (taps.length < TAPS_NEEDED) {
    $("tapText").textContent = `Keep tapping with every footfall: ${TAPS_NEEDED - taps.length} more.`;
    return;
  }
  const result = tapStride(taps, status.speed);
  taps = [];
  if (!result) {
    $("tapText").textContent = "That rhythm does not look like walking. Try again, one tap per footfall.";
    return;
  }
  profile = { ...profile, strideCm: result.strideCm };
  store.write("pad.profile", profile);
  $("tapText").textContent = `Stride set to ${result.strideCm} cm: ${result.cadence} steps a minute at ${kmh(status.speed)} km/h. Steps now come from distance and this stride.`;
  render();
}
$("tap").addEventListener("click", tap);

const KEYS = {
  t: tap,
  Escape: () => queue("stop"),
  ArrowUp: () => setTarget(pad.target + 100),
  ArrowDown: () => setTarget(pad.target - 100),
  " ": primaryAction,
};
document.addEventListener("keydown", (e) => {
  const act = KEYS[e.key];
  if (!act || e.metaKey || e.ctrlKey || e.altKey || $("profileDialog").open) return;
  // On the other tabs space and the arrows scroll the page, as anywhere else. Escape always stops.
  if (e.key !== "Escape" && $("panel-walk").hidden) return;
  if (e.key !== "Escape" && e.target.closest?.(e.key === "t" ? "input" : "button, input")) return;
  e.preventDefault();
  act();
});

function showBmi() {
  const value = bmi({ weightKg: $("weight").valueAsNumber, heightCm: $("height").valueAsNumber });
  $("bmi").textContent = value ? `Body mass index ${value.toFixed(1)}` : "";
}
// A web address typed into the settings, or null: nothing else may become a link.
function webAddress(text) {
  try {
    const url = new URL(text.trim());
    return ["http:", "https:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

$("openProfile").addEventListener("click", () => {
  $("weight").value = profile.weightKg ?? "";
  $("height").value = profile.heightCm ?? "";
  $("goal").value = goalMetres() / 1000;
  $("strideInput").value = profile.strideCm ?? "";
  $("watchSteps").checked = !profile.ignoreWatchSteps;
  $("birthYear").value = profile.birthYear ?? "";
  $("sex").value = profile.sex ?? "";
  $("watchUrl").value = profile.watchUrl ?? "";
  $("theme").value = localStorage.getItem("pad.theme") ?? "auto";
  showBmi();
  $("profileDialog").showModal();
});
$("weight").addEventListener("input", showBmi);
$("height").addEventListener("input", showBmi);
$("cancelProfile").addEventListener("click", () => $("profileDialog").close());
$("profileForm").addEventListener("submit", () => {
  const weightKg = $("weight").valueAsNumber;
  const heightCm = $("height").valueAsNumber;
  const goalKm = $("goal").valueAsNumber;
  const strideCm = $("strideInput").valueAsNumber;
  const birthYear = $("birthYear").valueAsNumber;
  localStorage.setItem("pad.theme", $("theme").value);
  applyTheme();
  profile = {
    ...(birthYear > 0 && { birthYear }),
    ...($("sex").value && { sex: $("sex").value }),
    ...(strideCm > 0 && { strideCm }),
    ...(!$("watchSteps").checked && { ignoreWatchSteps: true }),
    ...(weightKg > 0 && { weightKg }),
    ...(heightCm > 0 && { heightCm }),
    ...(goalKm > 0 && { goalKm }),
    ...(webAddress($("watchUrl").value) && { watchUrl: webAddress($("watchUrl").value) }),
  };
  store.write("pad.profile", profile);
  render();
  renderHistory();
});

const systemDark = matchMedia("(prefers-color-scheme: dark)");
function applyTheme() {
  const saved = localStorage.getItem("pad.theme");
  document.documentElement.dataset.theme =
    saved === "light" || saved === "dark" ? saved : systemDark.matches ? "dark" : "light";
  expedition.render();
}
systemDark.addEventListener("change", applyTheme);

function showTab(name) {
  for (const tab of TABS) {
    $(`tab-${tab}`).setAttribute("aria-selected", tab === name);
    $(`panel-${tab}`).hidden = tab !== name;
  }
  localStorage.setItem("pad.tab", name);
  // The map can only lay itself out once its tab is visible.
  expedition.render();
}
for (const tab of TABS) $(`tab-${tab}`).addEventListener("click", () => showTab(tab));
showTab(TABS.includes(localStorage.getItem("pad.tab")) ? localStorage.getItem("pad.tab") : "walk");

$("export").addEventListener("click", () => {
  const backup = {
    walks,
    profile,
    expedition: store.read("pad.expedition", null),
    theme: localStorage.getItem("pad.theme") ?? "auto",
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `walking-pad-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
});
$("import").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  let backup;
  try {
    backup = readBackup(JSON.parse(await file.text()));
  } catch {
    backup = null;
  }
  if (!backup) {
    $("notice").textContent = "That file is not an export from this dashboard.";
    return;
  }
  const known = new Set(backup.walks.map((w) => w.start));
  saveWalks([...backup.walks, ...walks.filter((w) => !known.has(w.start))]);
  // Walks merge. Settings and the expedition can only be one or the other, so ask
  // unless this browser has none of its own yet.
  const carries = backup.profile || backup.expedition;
  const blank = !Object.keys(profile).length && !store.read("pad.expedition", null);
  if (carries && (blank || confirm("Walks added. Also replace this browser's settings and expedition with the ones in the file?"))) {
    if (backup.profile) store.write("pad.profile", backup.profile);
    if (backup.expedition) store.write("pad.expedition", backup.expedition);
    if (backup.theme) localStorage.setItem("pad.theme", backup.theme);
    location.reload();
  }
});

const still = matchMedia("(prefers-reduced-motion: reduce)");
let offset = 0;
let lastTick = performance.now();
function roll(now) {
  const dt = (now - lastTick) / 1000;
  lastTick = now;
  if (belt() && !still.matches) {
    offset -= (belt().speed / 1000) * 90 * dt;
    $("belt").style.backgroundPositionX = `${offset}px`;
  }
  requestAnimationFrame(roll);
}
requestAnimationFrame(roll);

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});

// Other devices' changes arrive on the next sync: at load, once a minute while
// the page is in view, and whenever it comes back into view.
syncNow();
setInterval(() => document.visibilityState === "visible" && syncNow(), 60_000);
document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && syncNow());

setInterval(render, 1000);
render();
renderHistory();
