import { describe, expect, it } from 'vitest';

import { captureSave } from '../src/persistence';
import { buildDemoNetwork, populateDemoTrains } from '../src/rail/demoMap';
import { Network } from '../src/rail/network';
import { Sim } from '../src/rail/sim';
import { parseSave } from '../src/saveData';
import type { SaveData } from '../src/saveData';
import { GRID_SIZE, Heightfield, RES } from '../src/world/heightfield';

function starterSave(): SaveData {
  const hf = new Heightfield('alpine', 1);
  const { net, stations } = buildDemoNetwork(hf);
  const sim = new Sim(net);
  populateDemoTrains(sim, stations);
  return captureSave({
    hf,
    net,
    sim,
    placed: [{ type: 'tree_pine', x: 1, z: 2, rot: 0.5, scale: 1 }],
    hours: 12,
    drivenId: sim.trains[0].id,
  });
}

const parse = (d: unknown) => parseSave(JSON.stringify(d));
const mutate = (fn: (d: SaveData) => void) => {
  const d = JSON.parse(JSON.stringify(starterSave()));
  fn(d);
  return parse(d);
};

describe('parseSave', () => {
  it('accepts a real save and the result loads into a network', () => {
    const r = parse(starterSave());
    expect(r.ok).toBe(true);
    expect(r.ok && Network.fromJSON(r.data.net).nodes.size).toBeGreaterThan(0);
  });

  it('accepts signal types, segment speed limits, and restricted train state', () => {
    const d = starterSave();
    const sigNode = d.net.nodes.find((n) => Object.keys(n.signals).length > 0)!;
    const side = Object.keys(sigNode.signals)[0];
    sigNode.signals[side]!.type = 'shunt';
    d.net.segs[0].speedLimit = 18;
    d.trains[0].state!.restricted = true;
    d.exclusions = [
      { x: 10, z: 20, r: 1.5 },
      { minX: -50, minZ: -50, maxX: 50, maxZ: 50 },
    ];
    const r = parseSave(JSON.stringify(d));
    expect(r.ok).toBe(true);
  });

  it('accepts a version 1 save, which has no train state, and raises its version', () => {
    const v1 = JSON.parse(JSON.stringify(starterSave())) as Record<string, unknown> & SaveData;
    v1.v = 1 as never;
    for (const t of v1.trains) delete t.state;
    const r = parse(v1);
    expect(r.ok && r.data.v).toBe(2);
    expect(r.ok && r.data.trains[0].state).toBeUndefined();
  });

  it('accepts an empty map', () => {
    expect(
      mutate((d) =>
        Object.assign(d, { net: { nextId: 1, nodes: [], segs: [], stations: [] }, trains: [], drivenId: null }),
      ).ok,
    ).toBe(true);
  });

  it('rejects truncated text', () => {
    const text = JSON.stringify(starterSave());
    const r = parseSave(text.slice(0, text.length / 2));
    expect(r).toEqual({ ok: false, reason: expect.stringContaining('cut off') });
  });

  it('rejects the corrupt save that used to stop the game starting', () => {
    expect(parseSave('{"v":1,"preset":"alpine","seed":1}').ok).toBe(false);
  });

  it('rejects things that are not maps', () => {
    for (const t of ['null', '[]', '42', '"x"', '{}']) expect(parseSave(t).ok).toBe(false);
  });

  it.each([
    ['preset', (d: SaveData) => (d.preset = 'moon' as never)],
    ['seed as text', (d: SaveData) => (d.seed = '1' as never)],
    ['seed as NaN-like', (d: SaveData) => (d.seed = null as never)],
    ['odd edits', (d: SaveData) => (d.edits = [5] as never)],
    ['edit index', (d: SaveData) => (d.edits = [-1, 2] as never)],
    ['node x as text', (d: SaveData) => (d.net.nodes[0].x = '5' as never)],
    ['segment to missing node', (d: SaveData) => (d.net.segs[0].a = 99999 as never)],
    ['bad side', (d: SaveData) => (d.net.segs[0].sa = 0 as never)],
    ['bad bridge', (d: SaveData) => (d.net.segs[0].bridge = 'tunnel' as never)],
    ['station at missing node', (d: SaveData) => (d.net.stations[0].nodeId = 99999 as never)],
    ['switch to missing piece', (d: SaveData) => (d.net.nodes[0].sw = { '1': 99999 } as never)],
    ['scenery type', (d: SaveData) => (d.placed[0].type = 'ufo' as never)],
    ['car type', (d: SaveData) => (d.trains[0].cars[0].type = 'rocket' as never)],
    ['schedule station', (d: SaveData) => (d.trains[0].schedule = [99999] as never)],
    ['timetable times length', (d: SaveData) => (d.trains[0].times = [...d.trains[0].schedule.map(() => null), null])],
    ['timetable time of day', (d: SaveData) => (d.trains[0].times = d.trains[0].schedule.map(() => 90000))],
    ['timetable time type', (d: SaveData) => (d.trains[0].times = d.trains[0].schedule.map(() => '8am') as never)],
    ['timetable arrival', (d: SaveData) => (d.trains[0].arrivals = d.trains[0].schedule.map(() => -5))],
    ['timetable turns length', (d: SaveData) => (d.trains[0].turns = [])],
    ['timetable turn type', (d: SaveData) => (d.trains[0].turns = d.trains[0].schedule.map(() => 'yes') as never)],
    ['driven train', (d: SaveData) => (d.drivenId = 99999 as never)],
    ['train x', (d: SaveData) => (d.trains[0].x = 'far' as never)],
    ['trains not a list', (d: SaveData) => (d.trains = {} as never)],
    ['version', (d: SaveData) => (d.v = 3 as never)],
    ['trail not a list', (d: SaveData) => (d.trains[0].state!.trail = 5 as never)],
    ['empty trail', (d: SaveData) => (d.trains[0].state!.trail = [])],
    ['trail direction', (d: SaveData) => (d.trains[0].state!.trail[0].dir = 0 as never)],
    ['negative speed', (d: SaveData) => (d.trains[0].state!.speed = -1)],
    ['speed as text', (d: SaveData) => (d.trains[0].state!.speed = 'fast' as never)],
    ['emergency as text', (d: SaveData) => (d.trains[0].state!.emergency = 'no' as never)],
    ['target as text', (d: SaveData) => (d.trains[0].state!.targetStation = 'x' as never)],
    ['grant as number', (d: SaveData) => (d.trains[0].state!.grants = [1] as never)],
    ['score missing', (d: SaveData) => (d.trains[0].state!.score = null as never)],
    [
      'signal type',
      (d: SaveData) => {
        const sigNode = d.net.nodes.find((n) => Object.keys(n.signals).length > 0)!;
        sigNode.signals[Object.keys(sigNode.signals)[0]]!.type = 'semaphore' as never;
      },
    ],
    ['segment speed limit', (d: SaveData) => (d.net.segs[0].speedLimit = 0)],
    ['restricted flag', (d: SaveData) => (d.trains[0].state!.restricted = 'yes' as never)],
    ['exclusions not a list', (d: SaveData) => (d.exclusions = {} as never)],
    ['exclusion bad radius', (d: SaveData) => (d.exclusions = [{ x: 1, z: 2, r: 0 }])],
    ['exclusion bad bounds', (d: SaveData) => (d.exclusions = [{ minX: 10, minZ: 0, maxX: 5, maxZ: 5 }])],
    ['exclusion missing fields', (d: SaveData) => (d.exclusions = [{ x: 1, z: 2 } as never])],
    ['weather preset', (d: SaveData) => (d.weather = 'hurricane' as never)],
    ['terrain edit at GRID_SIZE', (d: SaveData) => (d.edits = [GRID_SIZE, 1])],
    ['duplicate station id', (d: SaveData) => d.net.stations.push({ ...d.net.stations[0] })],
    [
      'station id >= nextId',
      (d: SaveData) => {
        d.net.nextId = d.net.stations[0].id;
      },
    ],
    [
      'bad switch side key',
      (d: SaveData) => {
        d.net.nodes[0].sw['2'] = d.net.segs[0].id;
      },
    ],
    [
      'bad signal side key',
      (d: SaveData) => {
        d.net.nodes[0].signals['2'] = { hold: false };
      },
    ],
  ])('rejects a wrong %s', (_name, fn) => {
    const r = mutate(fn);
    expect(r).toEqual({ ok: false, reason: expect.stringMatching(/\S/) });
  });

  it('accepts terrain edits on the southern map edge up to GRID_SIZE - 1', () => {
    const southEdgeIdx = (RES - 1) * (RES + 1) + (RES - 1);
    const r = mutate((d) => (d.edits = [RES * RES, 2.5, southEdgeIdx, -1.5, GRID_SIZE - 1, 0.5]));
    expect(r.ok).toBe(true);
  });

  it('accepts valid weather presets and optional omitted weather', () => {
    for (const weather of ['clear', 'overcast', 'rain', 'snow', 'mist'] as const) {
      const r = mutate((d) => (d.weather = weather));
      expect(r).toMatchObject({ ok: true, data: { weather } });
    }
    const omitted = mutate((d) => delete d.weather);
    expect(omitted.ok).toBe(true);
    expect((omitted as { data: SaveData }).data.weather).toBeUndefined();
  });
});
