// Builds web/routes/*.json from the definitions below.
// Spot coordinates and descriptions come from Wikipedia page summaries, and the
// walking line between spots from the FOSSGIS OSRM foot router. Video titles
// and channels come from YouTube oEmbed, which also fails for videos that are
// gone or cannot be embedded.
// Run: node tools/build-routes.mjs [route-id ...]

import { readFile, readdir, writeFile } from "node:fs/promises";

const ROUTES = [
  {
    id: "rome",
    name: "Ancient Rome to Piazza del Popolo",
    place: "Rome, Italy",
    spots: [
      { wiki: "Circus Maximus", youtube: "Q2KuGQuXpng" },
      { wiki: "Colosseum", youtube: "9wguQaBYKec" },
      { wiki: "Roman Forum", youtube: "Q1hFeCS0Y3Y" },
      { wiki: "Victor Emmanuel II Monument", youtube: "p1E2oIHCU8w" },
      { wiki: "Pantheon, Rome", name: "Pantheon", youtube: "KaY8zqYfQI0" },
      { wiki: "Trevi Fountain", youtube: "wY9n_y_IYN8" },
      { wiki: "Spanish Steps", youtube: "TR0OWSRa0NE" },
      { wiki: "Piazza del Popolo", youtube: "xO74iwqC22c" },
    ],
  },
  {
    id: "camino",
    name: "Camino de Santiago",
    place: "France and Spain",
    spots: [
      { wiki: "Saint-Jean-Pied-de-Port" },
      { wiki: "Roncesvalles" },
      { wiki: "Pamplona" },
      { wiki: "Puente la Reina", name: "Puente la Reina" },
      { wiki: "Logroño" },
      { wiki: "Burgos" },
      { wiki: "León, Spain", name: "León" },
      { wiki: "Astorga, Spain", name: "Astorga" },
      { wiki: "Ponferrada" },
      { wiki: "O Cebreiro", name: "O Cebreiro" },
      { wiki: "Sarria" },
      { wiki: "Santiago de Compostela Cathedral" },
    ],
  },
  {
    id: "everest",
    name: "Everest Base Camp trek",
    place: "Khumbu, Nepal",
    spots: [
      { wiki: "Lukla" },
      { wiki: "Namche Bazaar" },
      { wiki: "Tengboche" },
      { wiki: "Dingboche" },
      // Wikipedia's coordinates are for the peak, these are the village.
      { wiki: "Lobuche", lat: 27.948, lon: 86.81 },
      // The router's trail network ends at Lobuche, so the glacier section is
      // drawn as straight lines and its distance is approximate.
      { wiki: "Gorakshep", name: "Gorak Shep", straight: true },
      { wiki: "Everest base camps", name: "Everest Base Camp", lat: 28.0072, lon: 86.8594, straight: true },
    ],
  },
];

const AGENT = { "User-Agent": "walking-pad-route-builder/1.0" };

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function getJson(url) {
  for (let attempt = 0; ; attempt++) {
    await pause(1000);
    const res = await fetch(url, { headers: AGENT });
    if (res.ok) return res.json();
    if (res.status !== 429 || attempt === 4) throw new Error(`${res.status} for ${url}`);
    await pause(15_000 * (attempt + 1));
  }
}

async function video(id) {
  if (!id) return null;
  const meta = await getJson(
    `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`,
  );
  return { id, title: meta.title, channel: meta.author_name };
}

async function describe(spot) {
  const page = await getJson(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(spot.wiki)}`);
  const where = spot.lat ? spot : page.coordinates;
  if (!where) throw new Error(`no coordinates on Wikipedia for ${spot.wiki}`);
  return {
    name: spot.name ?? page.title,
    lat: where.lat,
    lon: where.lon,
    text: page.extract,
    image: page.thumbnail?.source?.split("?")[0] ?? null,
    page: page.content_urls.desktop.page,
    video: await video(spot.youtube),
    straight: spot.straight ?? false,
  };
}

function metresBetween([lat1, lon1], [lat2, lon2]) {
  const rad = Math.PI / 180;
  const a =
    Math.sin(((lat2 - lat1) * rad) / 2) ** 2 +
    Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lon2 - lon1) * rad) / 2) ** 2;
  return 12_742_000 * Math.asin(Math.sqrt(a));
}

function thin(line, gap) {
  const kept = [line[0]];
  for (const point of line.slice(1, -1)) {
    if (metresBetween(kept.at(-1), point) >= gap) kept.push(point);
  }
  kept.push(line.at(-1));
  return kept;
}

async function build(def) {
  const spots = [];
  for (const spot of def.spots) spots.push(await describe(spot));
  const firstStraight = spots.findIndex((s) => s.straight);
  const onNetwork = firstStraight < 0 ? spots : spots.slice(0, firstStraight);
  const path = onNetwork.map((s) => `${s.lon},${s.lat}`).join(";");
  const routed = await getJson(
    `https://routing.openstreetmap.de/routed-foot/route/v1/foot/${path}?overview=full&geometries=geojson`,
  );
  if (routed.code !== "Ok") throw new Error(`routing failed for ${def.id}: ${routed.code}`);
  routed.waypoints.forEach((w, i) => {
    if (w.distance > 2000) throw new Error(`${onNetwork[i].name} is ${Math.round(w.distance)} m from any path`);
  });
  const route = routed.routes[0];
  const full = route.geometry.coordinates.map(([lon, lat]) => [+lat.toFixed(5), +lon.toFixed(5)]);
  let at = 0;
  spots.forEach((spot, i) => {
    if (spot.straight) {
      at += metresBetween(full.at(-1), [spot.lat, spot.lon]);
      full.push([spot.lat, spot.lon]);
    } else if (i > 0) {
      at += route.legs[i - 1].distance;
    }
    spot.at = Math.round(at);
    delete spot.straight;
  });
  const line = thin(full, Math.max(5, at / 3000));
  // Pin each spot to its nearest point on the line, in walking order, so the
  // app can place the dot exactly at a spot when its distance is reached.
  let from = 0;
  spots.forEach((spot, n) => {
    const target = n < onNetwork.length ? routed.waypoints[n].location.toReversed() : [spot.lat, spot.lon];
    let best = from;
    for (let i = from; i < line.length; i++) {
      if (metresBetween(line[i], target) < metresBetween(line[best], target)) best = i;
    }
    spot.i = n === spots.length - 1 ? line.length - 1 : best;
    from = best;
  });
  const out = { id: def.id, name: def.name, place: def.place, metres: Math.round(at), spots, line };
  await writeFile(new URL(`../web/routes/${def.id}.json`, import.meta.url), JSON.stringify(out));
  console.log(`${def.id}: ${(out.metres / 1000).toFixed(1)} km, ${line.length} points (from ${full.length})`);
  for (const s of spots) console.log(`  ${(s.at / 1000).toFixed(1).padStart(6)} km  ${s.name}  ${s.video?.channel ?? ""}`);
}

const wanted = process.argv.slice(2);
for (const def of ROUTES) {
  if (!wanted.length || wanted.includes(def.id)) await build(def);
}

const dir = new URL("../web/routes/", import.meta.url);
const index = [];
for (const file of (await readdir(dir)).filter((f) => f.endsWith(".json") && f !== "index.json").sort()) {
  const { id, name, place, metres, spots } = JSON.parse(await readFile(new URL(file, dir)));
  index.push({ id, name, place, metres, spots: spots.length });
}
index.sort((a, b) => a.metres - b.metres);
await writeFile(new URL("index.json", dir), JSON.stringify(index, null, 2));
