// What devices share through the storage service, and how two copies combine.
// The page and the service both run this file, so they cannot disagree.
//
// A copy is { walks, deleted, profile, profileAt, expedition, expeditionAt }:
// `deleted` lists the start times of walks removed on purpose, and each `At`
// is when that part last changed on some device.

export const emptyCopy = () => ({
  walks: [],
  deleted: [],
  profile: null,
  profileAt: 0,
  expedition: null,
  expeditionAt: 0,
});

import { isRecord } from "./stats.js";

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const stamp = (value) => (Number.isFinite(value) && value > 0 ? value : 0);

// A copy from outside (the network, a file on disk), made safe to merge, or null.
export function readCopy(value) {
  if (!isObject(value) || !Array.isArray(value.walks ?? []) || !Array.isArray(value.deleted ?? [])) return null;
  return {
    walks: (value.walks ?? []).filter(isRecord),
    deleted: (value.deleted ?? []).filter(Number.isFinite),
    profile: isObject(value.profile) ? value.profile : null,
    profileAt: stamp(value.profileAt),
    expedition: isObject(value.expedition) ? value.expedition : null,
    expeditionAt: stamp(value.expeditionAt),
  };
}

// The later change wins. With no time to go by (data from before syncing
// existed), the fuller one does, so a filled-in profile beats an empty one.
function later(a, aAt, b, bAt) {
  if (aAt !== bAt) return aAt > bAt ? [a, aAt] : [b, bAt];
  const [textA, textB] = [JSON.stringify(a ?? null), JSON.stringify(b ?? null)];
  // Equal in size too: any fixed rule will do, as long as every device applies the same one.
  const first = textA.length !== textB.length ? textA.length > textB.length : textA >= textB;
  return first ? [a, aAt] : [b, bAt];
}

// Combines two copies. The order of the arguments does not matter, and merging
// the same copy twice changes nothing, so devices can sync in any order.
export function merge(a, b) {
  const deleted = [...new Set([...a.deleted, ...b.deleted])].sort((x, y) => x - y);
  const gone = new Set(deleted);
  const byStart = new Map();
  for (const walk of [...a.walks, ...b.walks]) {
    if (gone.has(walk.start)) continue;
    const held = byStart.get(walk.start);
    // The same walk seen twice: the copy that ran longer is the newer one.
    if (!held || walk.end > held.end || (walk.end === held.end && JSON.stringify(walk) > JSON.stringify(held))) {
      byStart.set(walk.start, walk);
    }
  }
  const [profile, profileAt] = later(a.profile, a.profileAt, b.profile, b.profileAt);
  const [expedition, expeditionAt] = later(a.expedition, a.expeditionAt, b.expedition, b.expeditionAt);
  return {
    walks: [...byStart.values()].sort((x, y) => y.start - x.start),
    deleted,
    profile,
    profileAt,
    expedition,
    expeditionAt,
  };
}
