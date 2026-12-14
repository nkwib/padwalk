// The Expedition section: route picker, live map, spot card with narration and video.

import { measure, locate, progress, distanceSince } from "./expedition.js";

const $ = (id) => document.getElementById(id);
const KEY = "pad.expedition";
// Map colours follow the page theme.
function palette() {
  const css = getComputedStyle(document.documentElement);
  const read = (name) => css.getPropertyValue(name).trim();
  return { ahead: read("--muted"), walked: read("--go-text"), paper: read("--paper"), ink: read("--ink"), ring: read("--floor") };
}

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

async function getJson(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`${res.status} for ${path}`);
  return res.json();
}

// `walks` returns the saved walks, `activeStart` the start of a walk in progress
// (if any), `announce` shows a one-line message.
export function createExpeditionView({ store, walks, activeStart, announce }) {
  // { id, startedAt, seen, aloud }: seen is how many spots have been announced.
  let state = store.read(KEY, null);
  let routes = [];
  let route = null;
  let marks = null;
  let shown = -1;
  let listKey = "";
  let reading = false;
  let map = null;
  let drawn = null;

  const km = (metres) => (metres / 1000).toFixed(route && route.metres >= 100_000 ? 1 : 2);
  const save = () => store.write(KEY, state);

  function stopReading() {
    reading = false;
    window.speechSynthesis?.cancel();
    $("spotListen").textContent = "Listen";
  }

  // Chrome cuts off long utterances, so the text is queued sentence by sentence.
  function read(spot) {
    stopReading();
    const sentences = `${spot.name}. ${spot.text}`.match(/[^.!?]+[.!?]+|[^.!?]+$/g);
    const utterances = sentences.map((s) => Object.assign(new SpeechSynthesisUtterance(s.trim()), { lang: "en-GB" }));
    utterances.at(-1).onend = stopReading;
    reading = true;
    $("spotListen").textContent = "Stop reading";
    for (const u of utterances) speechSynthesis.speak(u);
  }

  function showSpot(i) {
    if (i === shown) return;
    stopReading();
    shown = i;
    const spot = route.spots[i];
    $("spot").hidden = false;
    $("spotName").textContent = spot.name;
    $("spotAt").textContent = i === 0 ? "Start of the route" : `${km(spot.at)} km along the route`;
    $("spotText").textContent = spot.text;
    $("spotImage").hidden = !spot.image;
    if (spot.image) $("spotImage").src = spot.image;
    $("spotPage").href = spot.page;
    $("spotListen").hidden = !window.speechSynthesis;
    const video = $("spotVideo");
    video.hidden = !spot.video;
    video.replaceChildren();
    // The text and photo are other people's work under a share-alike licence: each card says so.
    const link = (href, textContent) => el("a", { href, target: "_blank", rel: "noopener", textContent });
    const photo = spot.image?.match(/\/commons\/thumb\/[^/]+\/[^/]+\/([^/]+)\//)?.[1];
    $("spotCredit").replaceChildren(
      "Text: ",
      link(spot.page, "Wikipedia"),
      ", CC BY-SA 4.0. ",
      ...(photo ? ["Photo: ", link(`https://commons.wikimedia.org/wiki/File:${photo}`, "Wikimedia Commons"), ". "] : []),
    );
    if (spot.video) {
      video.append(
        el("iframe", {
          src: `https://www.youtube-nocookie.com/embed/${spot.video.id}`,
          title: spot.video.title,
          allow: "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share",
          allowFullscreen: true,
          referrerPolicy: "strict-origin-when-cross-origin",
          loading: "lazy",
        }),
      );
      $("spotCredit").append(
        `Video: “${spot.video.title}” by ${spot.video.channel}. `,
        el("a", { href: `https://www.youtube.com/watch?v=${spot.video.id}`, target: "_blank", rel: "noopener", textContent: "Open on YouTube" }),
      );
    }
  }

  function drawMap(walked, reached) {
    const L = window.L;
    $("mapMissing").hidden = Boolean(L);
    $("mapTools").hidden = $("map").hidden = !L;
    // Leaflet cannot size a map inside a hidden tab: wait until it is shown.
    if (!L || !$("map").offsetWidth) return;
    const theme = document.documentElement.dataset.theme;
    if (!map) {
      map = L.map("map", { scrollWheelZoom: false, zoomSnap: 0.25 });
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      }).addTo(map);
    }
    map.invalidateSize();
    if (drawn?.id !== route.id || drawn.theme !== theme) {
      drawn?.group.remove();
      const COLORS = palette();
      const group = L.layerGroup().addTo(map);
      const ahead = L.polyline(route.line, { color: COLORS.ahead, weight: 4, opacity: 0.7, dashArray: "2 8" }).addTo(group);
      const behind = L.polyline([], { color: COLORS.walked, weight: 5 }).addTo(group);
      const spots = route.spots.map((spot, i) =>
        L.circleMarker(route.line[spot.i], { radius: 6, weight: 2, fillOpacity: 1 })
          .bindTooltip(spot.name)
          .on("click", () => i < drawn.reached && showSpot(i))
          .addTo(group),
      );
      const me = L.circleMarker(route.line[0], { radius: 8, weight: 3, color: COLORS.ring, fillColor: COLORS.ink, fillOpacity: 1 }).addTo(group);
      drawn = { id: route.id, theme, colors: COLORS, group, ahead, behind, spots, me, reached: -1 };
      map.fitBounds(ahead.getBounds(), { padding: [16, 16] });
    }
    const at = locate(route, marks, walked);
    drawn.behind.setLatLngs(at.behind);
    drawn.me.setLatLng(at.point).bringToFront();
    drawn.point = at.point;
    if (drawn.reached !== reached) {
      drawn.reached = reached;
      drawn.spots.forEach((marker, i) =>
        marker.setStyle(
          i < reached
            ? { color: drawn.colors.walked, fillColor: drawn.colors.walked }
            : { color: drawn.colors.ahead, fillColor: drawn.colors.paper },
        ),
      );
    }
  }

  function renderSpotList(reached) {
    const key = `${route.id}:${reached}:${shown}`;
    if (key === listKey) return;
    listKey = key;
    $("expSpots").replaceChildren(
      ...route.spots.map((spot, i) => {
        const name =
          i < reached
            ? el("button", { className: "linklike", textContent: spot.name, onclick: () => showSpot(i) || render() })
            : el("span", { textContent: spot.name });
        const li = el("li", { className: i === shown ? "here" : i < reached ? "done" : "" }, el("div", {}, name, el("span", { textContent: `${km(spot.at)} km` })));
        return li;
      }),
    );
  }

  function renderPicker() {
    $("expText").textContent = "";
    $("expRoutes").replaceChildren(
      ...routes.map((r) =>
        el(
          "li",
          {},
          el("div", {}, el("strong", { textContent: r.name }), el("span", { className: "hint", textContent: `${r.place}. ${(r.metres / 1000).toFixed(1)} km, ${r.spots} spots.` })),
          el("button", { textContent: "Start", ariaLabel: `Start ${r.name}`, onclick: () => start(r.id) }),
        ),
      ),
    );
  }

  async function open() {
    try {
      route = await getJson(`routes/${state.id}.json`);
      marks = measure(route);
    } catch {
      route = null;
      $("expText").textContent = "This route could not be loaded.";
    }
    render();
  }

  function start(id) {
    state = { id, startedAt: activeStart() ?? Date.now(), seen: 0, aloud: false };
    save();
    open();
  }

  function leave() {
    stopReading();
    state = route = marks = null;
    shown = -1;
    listKey = "";
    save();
    render();
  }

  function render() {
    const active = Boolean(state && route);
    $("expPick").hidden = active;
    $("expLive").hidden = !active;
    if (!active) return renderPicker();

    const p = progress(route, distanceSince(walks(), state.startedAt));
    $("expName").textContent = route.name;
    $("expText").textContent = p.finished ? "Route complete" : `${km(p.walked)} of ${km(route.metres)} km`;
    $("expNext").textContent = p.finished
      ? `${route.place}. You walked all of it, ${km(route.metres)} km.`
      : `${route.place}. Next: ${p.next.name} in ${km(p.next.at - p.walked)} km.`;
    $("expFill").style.width = `${(p.walked / route.metres) * 100}%`;
    $("expAloud").checked = state.aloud;
    $("expLeave").textContent = p.finished ? "Choose another route" : "Leave this expedition";

    if (p.reached > state.seen) {
      const spot = route.spots[p.reached - 1];
      showSpot(p.reached - 1);
      announce(
        p.reached === 1
          ? `Expedition started at ${spot.name}.`
          : p.finished
            ? `You reached ${spot.name}. ${route.name} is complete.`
            : `You reached ${spot.name}.`,
      );
      if (state.aloud && window.speechSynthesis) read(spot);
    } else if (shown < 0) {
      showSpot(p.reached - 1);
    }
    if (p.reached !== state.seen) {
      state.seen = p.reached;
      save();
    }
    drawMap(p.walked, p.reached);
    renderSpotList(p.reached);
  }

  $("spotListen").addEventListener("click", () => (reading ? stopReading() : read(route.spots[shown])));
  $("spotImage").addEventListener("error", (e) => (e.target.hidden = true));
  $("expAloud").addEventListener("change", (e) => {
    state.aloud = e.target.checked;
    save();
  });
  $("expLeave").addEventListener("click", () => {
    const finished = progress(route, distanceSince(walks(), state.startedAt)).finished;
    if (finished || confirm(`Leave ${route.name}? Your walks are kept, your place on the route is not.`)) leave();
  });
  $("mapWhole").addEventListener("click", () => map.fitBounds(drawn.ahead.getBounds(), { padding: [16, 16] }));
  $("mapMe").addEventListener("click", () => map.setView(drawn.point, route.metres > 20_000 ? 13 : 16));

  getJson("routes/index.json")
    .then((index) => {
      routes = index;
      return state ? open() : render();
    })
    .catch(() => ($("expText").textContent = "Routes could not be loaded."));

  // Picks up a state another device changed and the sync brought here.
  function reload() {
    stopReading();
    state = store.read(KEY, null);
    route = marks = null;
    shown = -1;
    listKey = "";
    return state ? open() : render();
  }

  return { render, reload };
}
