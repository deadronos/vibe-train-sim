// Save format and validation. Kept free of Three.js and the DOM so tests can run it without WebGL.
import type { Network, SignalType } from './rail/network';
import type { TrainState } from './rail/sim';
import type { Car, CarType } from './rail/vehicles';
import type { Preset } from './world/heightfield';
import { GRID_SIZE } from './world/heightfield';
import type { PlacedItem, SceneryExclusion } from './world/scenery';
import { SCENERY_TYPES } from './world/scenery';
import type { Weather } from './world/weather';
import { WEATHERS } from './world/weather';

export interface SaveData {
  // Version 1 saves have no train state and load unchanged, with v raised to 2.
  v: 2;
  preset: Preset;
  seed: number;
  edits: number[];
  net: ReturnType<Network['toJSON']>;
  placed: PlacedItem[];
  /** Saved areas where procedurally generated scenery is suppressed. Missing from older saves. */
  exclusions?: SceneryExclusion[];
  hours: number;
  /** Saved weather preset. Missing from older saves (defaults to clear). */
  weather?: Weather;
  drivenId: number | null;
  trains: {
    id: number;
    name: string;
    cars: Car[];
    schedule: number[];
    /** Departure from each scheduled stop in seconds of the day, or null. Missing from older saves. */
    times?: (number | null)[];
    /** Arrival at each scheduled stop in seconds of the day, or null. Missing from older saves. */
    arrivals?: (number | null)[];
    /** Whether the train changes ends at each scheduled stop. Missing from older saves. */
    turns?: boolean[];
    schedIdx: number;
    ai: boolean;
    x: number;
    z: number;
    hx: number;
    hz: number;
    state?: TrainState;
  }[];
}

export type ParseResult = { ok: true; data: SaveData } | { ok: false; reason: string };

// Typed as records so adding a union member without listing it here fails to compile.
const PRESETS: Record<Preset, true> = { alpine: true, plains: true, desert: true, islands: true };
const SCENERY = SCENERY_TYPES;
const CAR_TYPES: Record<CarType, true> = {
  loco_diesel: true,
  loco_freight: true,
  loco_light: true,
  coach: true,
  wagon_box: true,
  wagon_tank: true,
};
const BRIDGES = ['auto', 'force', 'none'];
const SIGNAL_TYPES: Record<SignalType, true> = { main: true, distant: true, shunt: true };

class Bad extends Error {}
const fail = (what: string): never => {
  throw new Bad(what);
};

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const num = (x: unknown, what: string) => (typeof x === 'number' && Number.isFinite(x) ? x : fail(what));
const int = (x: unknown, what: string) => (Number.isInteger(x) ? (x as number) : fail(what));
const str = (x: unknown, what: string) => (typeof x === 'string' ? x : fail(what));
const bool = (x: unknown, what: string) => (typeof x === 'boolean' ? x : fail(what));
const side = (x: unknown, what: string) => (x === 1 || x === -1 ? x : fail(what));
const arr = (x: unknown, what: string): unknown[] => (Array.isArray(x) ? x : fail(what));
const obj = (x: unknown, what: string) => (isObj(x) ? x : fail(what));
const oneOf = (x: unknown, allowed: object | string[], what: string) =>
  typeof x === 'string' && (Array.isArray(allowed) ? allowed.includes(x) : Object.hasOwn(allowed, x)) ? x : fail(what);

function checkNet(raw: unknown) {
  const net = obj(raw, 'the track network is missing');
  const nextId = int(net.nextId, 'the track network has no next id');
  const nodeIds = new Set<number>();
  const nodes = arr(net.nodes, 'the list of track points is missing').map((n) => {
    const o = obj(n, 'a track point is not an object');
    const id = int(o.id, 'a track point has no id');
    if (nodeIds.has(id)) fail(`track point ${id} appears twice`);
    nodeIds.add(id);
    for (const k of ['x', 'y', 'z', 'dx', 'dz']) num(o[k], `track point ${id} has a bad ${k}`);
    if (Math.hypot(o.dx as number, o.dz as number) < 1e-6) fail(`track point ${id} has no direction`);
    obj(o.sw, `track point ${id} has no switch list`);
    for (const k of Object.keys(o.sw as object)) {
      if (k !== '1' && k !== '-1') fail(`track point ${id} has a bad switch side`);
    }
    obj(o.signals, `track point ${id} has no signal list`);
    for (const [k, s] of Object.entries(o.signals as object)) {
      if (k !== '1' && k !== '-1') fail(`track point ${id} has a bad signal side`);
      if (s !== undefined) {
        const so = obj(s, `track point ${id} has a bad signal`);
        bool(so.hold, `track point ${id} has a bad signal`);
        if (so.type !== undefined) oneOf(so.type, SIGNAL_TYPES, `track point ${id} has an unknown signal type`);
      }
    }
    return o;
  });
  const segIds = new Set<number>();
  for (const s of arr(net.segs, 'the list of track pieces is missing')) {
    const o = obj(s, 'a track piece is not an object');
    const id = int(o.id, 'a track piece has no id');
    if (segIds.has(id)) fail(`track piece ${id} appears twice`);
    segIds.add(id);
    for (const k of ['a', 'b']) {
      if (!nodeIds.has(o[k] as number)) fail(`track piece ${id} points to a track point that does not exist`);
    }
    side(o.sa, `track piece ${id} has a bad side`);
    side(o.sb, `track piece ${id} has a bad side`);
    oneOf(o.bridge, BRIDGES, `track piece ${id} has a bad bridge setting`);
    if (o.speedLimit !== undefined) {
      const lim = num(o.speedLimit, `track piece ${id} has a bad speed limit`);
      if (lim <= 0 || lim > 100) fail(`track piece ${id} has a bad speed limit`);
    }
  }
  for (const o of nodes) {
    for (const v of Object.values(o.sw as object)) {
      if (v !== undefined && !segIds.has(v as number))
        fail(`track point ${String(o.id)} has a switch set to a missing piece`);
    }
  }
  const stationIds = new Set<number>();
  for (const s of arr(net.stations, 'the list of stations is missing')) {
    const o = obj(s, 'a station is not an object');
    const id = int(o.id, 'a station has no id');
    if (stationIds.has(id)) fail(`station ${id} appears twice`);
    stationIds.add(id);
    str(o.name, `station ${id} has no name`);
    if (!nodeIds.has(o.nodeId as number)) fail(`station ${id} points to a track point that does not exist`);
    side(o.platformSide, `station ${id} has a bad platform side`);
    if (num(o.length, `station ${id} has a bad length`) <= 0) fail(`station ${id} has a bad length`);
  }
  for (const id of [...nodeIds, ...segIds, ...stationIds])
    if (id >= nextId) fail('the track network has a bad next id');
  return stationIds;
}

function checkPieces(raw: unknown, what: string) {
  for (const p of arr(raw, what)) {
    const o = obj(p, what);
    int(o.seg, what);
    side(o.dir, what);
  }
}

function checkTrainState(raw: unknown, id: number) {
  const what = `train ${id} has a bad saved state`;
  const s = obj(raw, what);
  checkPieces(s.trail, what);
  if (!(s.trail as unknown[]).length) fail(what);
  checkPieces(s.route, what);
  for (const k of ['headS', 'speed', 'throttle', 'brake', 'dynamic', 'airBrake', 'dwell', 'stopRemain', 'stuck'])
    num(s[k], what);
  num(s.crashCooldown, what);
  if ((s.speed as number) < 0) fail(what);
  bool(s.emergency, what);
  if (s.targetStation !== null) int(s.targetStation, what);
  for (const g of arr(s.grants, what)) str(g, what);
  const score = obj(s.score, what);
  num(score.spads, what);
  num(score.stops, what);
  if (s.damaged !== undefined) bool(s.damaged, what);
  if (s.restricted !== undefined) bool(s.restricted, what);
}

function check(d: Record<string, unknown>): SaveData {
  if (d.v !== 1 && d.v !== 2) fail('it was saved by a different version of the game');
  oneOf(d.preset, PRESETS, 'the landscape type is unknown');
  num(d.seed, 'the landscape seed is not a number');
  const edits = arr(d.edits, 'the terrain edits are missing');
  if (edits.length % 2) fail('the terrain edits are cut off');
  for (let i = 0; i < edits.length; i += 2) {
    const k = edits[i];
    if (!Number.isInteger(k) || (k as number) < 0 || (k as number) >= GRID_SIZE) fail('a terrain edit is out of range');
    num(edits[i + 1], 'a terrain edit is not a number');
  }
  const stationIds = checkNet(d.net);
  for (const p of arr(d.placed, 'the scenery list is missing')) {
    const o = obj(p, 'a scenery item is not an object');
    oneOf(o.type, SCENERY, 'a scenery item has an unknown type');
    for (const k of ['x', 'z', 'rot', 'scale']) num(o[k], `a scenery item has a bad ${k}`);
  }
  if (d.exclusions !== undefined) {
    for (const ex of arr(d.exclusions, 'the removed scenery list is not a list')) {
      const o = obj(ex, 'a removed scenery area is not an object');
      if ('r' in o) {
        for (const k of ['x', 'z']) num(o[k], 'a removed scenery area has a bad position');
        if (num(o.r, 'a removed scenery area has a bad radius') <= 0) fail('a removed scenery area has a bad radius');
      } else {
        const minX = num(o.minX, 'a removed scenery area has a bad bound');
        const minZ = num(o.minZ, 'a removed scenery area has a bad bound');
        const maxX = num(o.maxX, 'a removed scenery area has a bad bound');
        const maxZ = num(o.maxZ, 'a removed scenery area has a bad bound');
        if (minX > maxX || minZ > maxZ) fail('a removed scenery area has inverted bounds');
      }
    }
  }
  num(d.hours, 'the time of day is not a number');
  if (d.weather !== undefined) oneOf(d.weather, WEATHERS, 'the weather setting is unknown');
  const trainIds = new Set<number>();
  for (const t of arr(d.trains, 'the train list is missing')) {
    const o = obj(t, 'a train is not an object');
    const id = int(o.id, 'a train has no id');
    if (trainIds.has(id)) fail(`train ${id} appears twice`);
    trainIds.add(id);
    str(o.name, `train ${id} has no name`);
    const cars = arr(o.cars, `train ${id} has no cars`);
    if (!cars.length) fail(`train ${id} has no cars`);
    for (const c of cars) {
      const co = obj(c, `train ${id} has a bad car`);
      oneOf(co.type, CAR_TYPES, `train ${id} has a car of an unknown type`);
      bool(co.flip, `train ${id} has a bad car`);
      if (co.loaded !== undefined) bool(co.loaded, `train ${id} has a bad car`);
    }
    for (const s of arr(o.schedule, `train ${id} has no timetable`)) {
      if (!stationIds.has(s as number)) fail(`train ${id} has a timetable stop at a station that does not exist`);
    }
    const stops = (o.schedule as unknown[]).length;
    for (const key of ['times', 'arrivals'] as const) {
      if (o[key] === undefined) continue;
      const times = arr(o[key], `train ${id} has bad timetable times`);
      if (times.length !== stops) fail(`train ${id} has a time for each stop missing`);
      for (const v of times) {
        if (v !== null && (num(v, `train ${id} has a bad timetable time`) < 0 || (v as number) >= 86400))
          fail(`train ${id} has a timetable time outside the day`);
      }
    }
    if (o.turns !== undefined) {
      const turns = arr(o.turns, `train ${id} has bad timetable turns`);
      if (turns.length !== stops) fail(`train ${id} has a turn for each stop missing`);
      for (const v of turns) bool(v, `train ${id} has a bad timetable turn`);
    }
    if (int(o.schedIdx, `train ${id} has a bad timetable position`) < 0)
      fail(`train ${id} has a bad timetable position`);
    bool(o.ai, `train ${id} has a bad driver setting`);
    for (const k of ['x', 'z', 'hx', 'hz']) num(o[k], `train ${id} has a bad position`);
    if (o.state !== undefined) checkTrainState(o.state, id);
  }
  if (d.drivenId !== null && !trainIds.has(d.drivenId as number)) fail('the driven train does not exist');
  return { ...d, v: 2 } as unknown as SaveData;
}

/** Validates a whole save so applying it cannot fail halfway. The reason is a plain-words fragment. */
export function parseSave(text: string): ParseResult {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'the file is cut off or is not a map' };
  }
  try {
    if (!isObj(json)) throw new Bad('it is not a map');
    return { ok: true, data: check(json) };
  } catch (e) {
    if (e instanceof Bad) return { ok: false, reason: e.message };
    throw e;
  }
}
