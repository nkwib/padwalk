// Tour of famous walks, the daily goal and badges. Everything here is derived
// from the recorded walks, so nothing extra is stored.

import { daily, dayStart } from "./stats.js";

export const DEFAULT_GOAL_KM = 2;

const DAY_MS = 86_400_000;

export const ROUTES = [
  { id: "linden", name: "Unter den Linden", city: "Berlin", metres: 1500, path: "Brandenburg Gate to the Schlossbrücke" },
  { id: "royal-mile", name: "Royal Mile", city: "Edinburgh", metres: 1800, path: "Edinburgh Castle to Holyrood Palace" },
  { id: "brooklyn-bridge", name: "Brooklyn Bridge", city: "New York", metres: 1800, path: "Manhattan to Brooklyn over the East River" },
  { id: "champs-elysees", name: "Champs-Élysées", city: "Paris", metres: 1900, path: "Place de la Concorde to the Arc de Triomphe" },
  { id: "andrassy", name: "Andrássy út", city: "Budapest", metres: 2300, path: "Erzsébet tér to Heroes' Square" },
  { id: "national-mall", name: "National Mall", city: "Washington", metres: 3000, path: "Capitol steps to the Lincoln Memorial" },
  { id: "central-park", name: "Central Park, end to end", city: "New York", metres: 4000, path: "59th Street to 110th Street" },
  { id: "imperial-palace", name: "Imperial Palace loop", city: "Tokyo", metres: 5000, path: "Once around the palace moat" },
  { id: "ringstrasse", name: "Ringstrasse", city: "Vienna", metres: 5300, path: "The full ring around the old town" },
  { id: "cheonggyecheon", name: "Cheonggyecheon", city: "Seoul", metres: 5800, path: "The restored stream through downtown" },
  { id: "castellana", name: "Paseo de la Castellana", city: "Madrid", metres: 6300, path: "Plaza de Colón north to the M-30" },
  { id: "rideau", name: "Rideau Canal Skateway", city: "Ottawa", metres: 7800, path: "Downtown to Dows Lake" },
  { id: "central-park-loop", name: "Central Park loop", city: "New York", metres: 9700, path: "The full loop on the park drives" },
  { id: "aurelian-walls", name: "Aurelian Walls", city: "Rome", metres: 19000, path: "The whole circuit of the ancient walls" },
  { id: "manhattan", name: "Manhattan, end to end", city: "New York", metres: 21600, path: "Inwood down to the Battery" },
  { id: "marathon", name: "Marathon to Athens", city: "Athens", metres: 42195, path: "The original marathon course" },
];

const byStart = (walks) => [...walks].sort((a, b) => a.start - b.start);

// Stops are walked in order. Each walk's distance spills into the next stop.
export function tour(walks) {
  const stops = ROUTES.map((route) => ({ route, completedAt: null }));
  let index = 0;
  let into = 0;
  for (const walk of byStart(walks)) {
    into += walk.distance;
    while (index < stops.length && into >= stops[index].route.metres) {
      into -= stops[index].route.metres;
      stops[index].completedAt = walk.end;
      index++;
    }
  }
  return { stops, index, into: index < stops.length ? into : 0 };
}

export function week(walks, goalMetres, now) {
  return daily(walks, 7, now).map((d) => ({ ...d, met: d.distance >= goalMetres }));
}

function goalDays(walks, goalMetres) {
  const totals = new Map();
  for (const w of walks) {
    const day = dayStart(w.start);
    totals.set(day, (totals.get(day) ?? 0) + w.distance);
  }
  return [...totals].filter(([, metres]) => metres >= goalMetres).map(([day]) => day).sort((a, b) => a - b);
}

// The day a run of `count` goal days first fits inside `spanDays` calendar days.
function firstCluster(days, count, spanDays) {
  for (let i = count - 1; i < days.length; i++) {
    if (days[i] - days[i - count + 1] < (spanDays - 0.5) * DAY_MS) return days[i];
  }
  return null;
}

const BADGES = [
  { id: "first", name: "First goal day", detail: "Meet your daily goal once", earned: (d) => d[0] ?? null },
  { id: "three", name: "Three in a week", detail: "3 goal days within 7 days", earned: (d) => firstCluster(d, 3, 7) },
  { id: "five", name: "Five in a week", detail: "5 goal days within 7 days", earned: (d) => firstCluster(d, 5, 7) },
  { id: "seven", name: "Full week", detail: "7 goal days in a row", earned: (d) => firstCluster(d, 7, 7) },
  { id: "thirty", name: "Thirty goal days", detail: "30 goal days in total", earned: (d) => d[29] ?? null },
];

export function badges(walks, goalMetres) {
  const days = goalDays(walks, goalMetres);
  return BADGES.map(({ id, name, detail, earned }) => ({ id, name, detail, earnedAt: earned(days) }));
}
