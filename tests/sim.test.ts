import { describe, expect, it } from 'vitest';

import { buildDemoNetwork, populateDemoTrains, SHUTTLE } from '../src/rail/demoMap';
import { Network } from '../src/rail/network';
import { Sim, Train } from '../src/rail/sim';
import { walkTrack } from '../src/rail/walk';
import { Heightfield } from '../src/world/heightfield';

function line() {
  const net = new Network();
  const a = net.addNode(0, 10, 0, 1, 0);
  const b = net.addNode(500, 10, 0, 1, 0);
  const c = net.addNode(1000, 10, 0, 1, 0);
  const s1 = net.addSegment(a.id, 1, b.id, -1);
  const s2 = net.addSegment(b.id, 1, c.id, -1);
  return { net, a, b, c, s1, s2 };
}

describe('network', () => {
  it('builds nearly straight geometry at the right length', () => {
    const { net, s1 } = line();
    expect(net.geom.get(s1.id)!.length).toBeCloseTo(500, 0);
  });

  it('turns a side with two segments into a throwable junction', () => {
    const { net, b, s2 } = line();
    const d = net.addNode(900, 10, 300, 0.7, 0.7);
    const branch = net.addSegment(b.id, 1, d.id, -1);
    expect(net.isJunction(b.id)).toBe(true);
    expect(net.selected(b.id, 1)).toBe(s2.id);
    net.throwSwitch(b.id, 1);
    expect(net.selected(b.id, 1)).toBe(branch.id);
  });

  it('keeps connectivity through a split', () => {
    const { net, s1 } = line();
    const before = net.segs.size;
    const n = net.split(s1.id, 200);
    expect(net.segs.size).toBe(before + 1);
    expect(n.x).toBeCloseTo(200, 0);
    expect(net.exit(s1.id, 1).node).toBe(n.id);
    expect(net.attached(n.id, 1).length).toBe(1);
  });

  it('round-trips through JSON', () => {
    const { net, b } = line();
    b.signals[1] = { hold: true };
    const copy = Network.fromJSON(JSON.parse(JSON.stringify(net.toJSON())));
    expect(copy.segs.size).toBe(net.segs.size);
    expect(copy.nodes.get(b.id)!.signals[1]!.hold).toBe(true);
  });

  it('removes orphan nodes and stations with a deleted segment', () => {
    const { net, c, s2, b } = line();
    net.stations.push({ id: 99, name: 'X', nodeId: c.id, platformSide: 1, length: 100 });
    net.removeSegment(s2.id);
    expect(net.nodes.has(c.id)).toBe(false);
    expect(net.stations.length).toBe(0);
    expect(net.nodes.has(b.id)).toBe(true);
  });
});

describe('signals', () => {
  it('holds a train at red and releases it when the hold clears', () => {
    const { net, b, s1 } = line();
    b.signals[1] = { hold: true };
    const sim = new Sim(net);
    const t = new Train(1, 'T', SHUTTLE());
    sim.trains.push(t);
    sim.place(t, s1.id, 100, 1);
    for (let i = 0; i < 60 * 30; i++) sim.update(1 / 30);
    const stopped = sim.head(t);
    expect(t.speed).toBeLessThan(0.3);
    expect(stopped.seg).toBe(s1.id);
    expect(stopped.x).toBeLessThan(500);
    expect(stopped.x).toBeGreaterThan(440);
    expect(sim.aspects.get(`${b.id}:1`)).toBe('red');
    b.signals[1].hold = false;
    for (let i = 0; i < 30 * 30; i++) sim.update(1 / 30);
    expect(sim.head(t).x).toBeGreaterThan(500);
  });

  it('shows red for occupied blocks and yellow before a red', () => {
    const { net, a, b, c, s2 } = line();
    a.signals[1] = { hold: false };
    b.signals[1] = { hold: false };
    const sim = new Sim(net);
    const t = new Train(1, 'T', SHUTTLE());
    t.ai = false;
    sim.trains.push(t);
    sim.place(t, s2.id, 300, 1);
    sim.update(0.2);
    sim.update(0.2);
    expect(sim.aspects.get(`${b.id}:1`)).toBe('red');
    expect(sim.aspects.get(`${a.id}:1`)).toBe('yellow');
    void c;
  });

  it('reports a player passing a held signal', () => {
    const { net, b, s1 } = line();
    b.signals[1] = { hold: true };
    const sim = new Sim(net);
    const t = new Train(1, 'T', SHUTTLE());
    t.ai = false;
    t.throttle = 1;
    sim.trains.push(t);
    sim.place(t, s1.id, 200, 1);
    const events: string[] = [];
    sim.onEvent = (e) => events.push(e.kind);
    for (let i = 0; i < 60 * 30; i++) sim.update(1 / 30);
    expect(events).toContain('spad');
  });

  it('stops at a dead end instead of running through', () => {
    const { net, s2, c } = line();
    const sim = new Sim(net);
    const t = new Train(1, 'T', SHUTTLE());
    sim.trains.push(t);
    sim.place(t, s2.id, 100, 1);
    for (let i = 0; i < 120 * 30; i++) sim.update(1 / 30);
    expect(t.speed).toBeLessThan(0.3);
    expect(sim.head(t).x).toBeLessThanOrEqual(c.x);
    expect(sim.head(t).x).toBeGreaterThan(c.x - 30);
  });
});

describe('train motion', () => {
  it('keeps the consist at its length through reversal', () => {
    const { net, s1 } = line();
    const sim = new Sim(net);
    const t = new Train(1, 'T', SHUTTLE());
    t.ai = false;
    sim.trains.push(t);
    sim.place(t, s1.id, 200, 1);
    const tailBefore = sim.behind(t, t.length).x;
    const headBefore = sim.head(t).x;
    expect(sim.reverse(t)).toBe(true);
    expect(sim.head(t).x).toBeCloseTo(tailBefore, 0);
    expect(sim.behind(t, t.length).x).toBeCloseTo(headBefore, 0);
    expect(t.cars[0].flip).toBe(true);
  });

  it('slides forward when spawned against a dead end', () => {
    const { net, s1 } = line();
    const sim = new Sim(net);
    const t = new Train(1, 'T', SHUTTLE());
    sim.trains.push(t);
    sim.place(t, s1.id, 5, 1);
    expect(sim.head(t).x).toBeGreaterThan(t.length - 5);
  });

  it('follows the selected switch route', () => {
    const { net, b, s1 } = line();
    const d = net.addNode(900, 10, 300, 0.7, 0.7);
    const branch = net.addSegment(b.id, 1, d.id, -1);
    net.throwSwitch(b.id, 1);
    const sim = new Sim(net);
    const t = new Train(1, 'T', SHUTTLE());
    sim.trains.push(t);
    sim.place(t, s1.id, 300, 1);
    for (let i = 0; i < 60 * 30; i++) sim.update(1 / 30);
    expect(sim.head(t).seg).toBe(branch.id);
  });
});

describe('gradients', () => {
  // A 5% grade rising from a to b, 2 km long.
  function grade(rising = true) {
    const net = new Network();
    const a = net.addNode(0, rising ? 0 : 100, 0, 1, 0);
    const b = net.addNode(2000, rising ? 100 : 0, 0, 1, 0);
    const seg = net.addSegment(a.id, 1, b.id, -1);
    return { net, seg };
  }

  // Coasts for 10 s from 20 m/s and returns the height change and final speed.
  function coast(rising: boolean, dir: 1 | -1) {
    const { net, seg } = grade(rising);
    const sim = new Sim(net);
    const t = new Train(1, 'T', SHUTTLE());
    t.ai = false;
    sim.trains.push(t);
    sim.place(t, seg.id, dir > 0 ? 400 : 1600, dir);
    t.speed = 20;
    const y0 = sim.head(t).y;
    for (let i = 0; i < 100; i++) sim.update(0.1);
    return { climb: sim.head(t).y - y0, speed: t.speed };
  }

  it.each([
    ['a to b on a rising segment', true, 1],
    ['b to a on a falling segment', false, -1],
  ] as const)('slows a climbing train, travelling %s', (_name, rising, dir) => {
    const { climb, speed } = coast(rising, dir);
    expect(climb).toBeGreaterThan(0);
    expect(speed).toBeLessThan(16);
  });

  it.each([
    ['b to a on a rising segment', true, -1],
    ['a to b on a falling segment', false, 1],
  ] as const)('speeds up a descending train, travelling %s', (_name, rising, dir) => {
    const { climb, speed } = coast(rising, dir);
    expect(climb).toBeLessThan(0);
    expect(speed).toBeGreaterThan(20);
  });

  it('feels the same grade whichever way the segment was drawn', () => {
    expect(coast(true, 1).speed).toBeCloseTo(coast(false, -1).speed, 1);
    expect(coast(true, -1).speed).toBeCloseTo(coast(false, 1).speed, 1);
  });

  it.each([
    ['along', 1],
    ['against', -1],
  ] as const)('lets the autopilot stop at a red signal on a steep descent, travelling %s the segment', (_name, dir) => {
    const net = new Network();
    // Falls 7% in the direction of travel, the steepest grade the editor allows.
    const a = net.addNode(0, dir > 0 ? 140 : 0, 0, 1, 0);
    const b = net.addNode(2000, dir > 0 ? 0 : 140, 0, 1, 0);
    const seg = net.addSegment(a.id, 1, b.id, -1);
    const sig = net.split(seg.id, 1000);
    sig.signals[dir] = { hold: true };
    const start = dir > 0 ? seg.id : net.attached(sig.id, 1)[0];
    const sim = new Sim(net);
    const t = new Train(1, 'T', SHUTTLE());
    sim.trains.push(t);
    sim.place(t, start, dir > 0 ? 300 : net.geom.get(start)!.length - 300, dir);
    const events: string[] = [];
    sim.onEvent = (e) => events.push(e.kind);
    for (let i = 0; i < 180 * 30; i++) sim.update(1 / 30);
    expect(events).not.toContain('spad');
    expect(t.speed).toBeLessThan(0.3);
    expect(Math.abs(sim.head(t).x - sig.x)).toBeLessThan(60);
  });
});

describe('deadlock handling', () => {
  it('never reverses a train waiting at a held signal', () => {
    const { net, b, s1 } = line();
    b.signals[1] = { hold: true };
    const sim = new Sim(net);
    const t = new Train(1, 'T', SHUTTLE());
    sim.trains.push(t);
    sim.place(t, s1.id, 100, 1);
    for (let i = 0; i < 300 * 10; i++) sim.update(0.1);
    expect(t.cars[0].flip).toBe(false);
    expect(sim.head(t).x).toBeGreaterThan(440);
  });

  it('resolves two trains meeting head-on between signals', () => {
    const net = new Network();
    const a = net.addNode(0, 10, 0, 1, 0);
    const b = net.addNode(600, 10, 0, 1, 0);
    const c = net.addNode(1200, 10, 0, 1, 0);
    const d = net.addNode(1800, 10, 0, 1, 0);
    const s1 = net.addSegment(a.id, 1, b.id, -1);
    net.addSegment(b.id, 1, c.id, -1);
    const s3 = net.addSegment(c.id, 1, d.id, -1);
    b.signals[1] = { hold: false };
    c.signals[-1] = { hold: false };
    const sim = new Sim(net);
    const east = new Train(1, 'East', SHUTTLE());
    const west = new Train(2, 'West', SHUTTLE());
    sim.trains.push(east, west);
    sim.place(east, s1.id, 300, 1);
    sim.place(west, s3.id, 300, -1);
    const events: string[] = [];
    sim.onEvent = (e) => events.push(e.kind);
    for (let i = 0; i < 300 * 10; i++) sim.update(0.1);
    expect(events).not.toContain('collision');
  });
});

describe('demo map', () => {
  it('runs 40 simulated minutes with every train still calling at stations and no collisions', () => {
    const hf = new Heightfield('alpine', 1);
    const { net, stations } = buildDemoNetwork(hf);
    const sim = new Sim(net);
    populateDemoTrains(sim, stations);
    const events: string[] = [];
    sim.onEvent = (e) => events.push(e.kind + ':' + e.text);
    for (let i = 0; i < 40 * 60 * 10; i++) sim.update(0.1);
    expect(events.filter((e) => e.startsWith('collision'))).toEqual([]);
    expect(events.filter((e) => e.startsWith('buffer'))).toEqual([]);
    for (const t of sim.trains) {
      expect(t.score.stops, `${t.name} made too few stops`).toBeGreaterThan(8);
    }
    let worstRadius = Infinity;
    for (const g of net.geom.values()) worstRadius = Math.min(worstRadius, g.minRadius);
    expect(worstRadius).toBeGreaterThan(100);
  });
});

describe('editing under running trains', () => {
  function runningTrain() {
    const { net, a, c, s1, s2 } = line();
    net.stations.push({ id: net.id(), name: 'End', nodeId: c.id, platformSide: 1, length: 140 });
    const sim = new Sim(net);
    const t = new Train(1, 'T', SHUTTLE());
    sim.trains.push(t);
    sim.place(t, s1.id, 100, 1);
    sim.plan(t, false);
    for (let i = 0; i < 20 * 30; i++) sim.update(1 / 30);
    expect(t.speed).toBeGreaterThan(5);
    return { net, sim, t, a, s1, s2 };
  }

  it('leaves trains alone when no track changed', () => {
    const { net, sim, t } = runningTrain();
    const speed = t.speed;
    const target = t.targetStation;
    net.version++;
    expect(sim.syncTrack()).toEqual([]);
    expect(t.speed).toBe(speed);
    expect(t.targetStation).toBe(target);
    expect(t.route.length).toBeGreaterThan(0);
  });

  it('leaves trains alone when a signal is placed away from them', () => {
    const { net, sim, t, s2 } = runningTrain();
    const speed = t.speed;
    const target = t.targetStation;
    const far = net.split(s2.id, 250);
    far.signals[1] = { hold: false };
    // The split changes segment ids ahead, but not under the train.
    expect(t.trail.every((p) => p.seg !== s2.id)).toBe(true);
    expect(sim.syncTrack()).toEqual([]);
    expect(t.speed).toBe(speed);
    expect(t.targetStation).toBe(target);
    expect(t.route.length).toBeGreaterThan(0);
  });

  it('keeps a train moving and on its way when its segment is split for a signal', () => {
    const { net, sim, t, s1 } = runningTrain();
    expect(t.trail.some((p) => p.seg === s1.id)).toBe(true);
    const before = sim.head(t).x;
    const speed = t.speed;
    const target = t.targetStation;
    net.split(s1.id, 300).signals[1] = { hold: false };
    expect(sim.syncTrack()).toEqual([]);
    expect(sim.head(t).x).toBeCloseTo(before, 0);
    expect(t.speed).toBe(speed);
    expect(t.targetStation).toBe(target);
    expect(t.route.length).toBeGreaterThan(0);
    for (let i = 0; i < 10 * 30; i++) sim.update(1 / 30);
    expect(sim.head(t).x).toBeGreaterThan(before + 50);
  });

  it('keeps the platform wait of a train at a station when its track is split', () => {
    const { net, sim, t, s2 } = runningTrain();
    sim.place(t, s2.id, 400, 1);
    t.dwell = 12;
    t.speed = 0;
    sim.update(1 / 30);
    net.split(s2.id, 450);
    sim.syncTrack();
    expect(t.dwell).toBeGreaterThan(11);
  });

  it('re-seats a train whose track was deleted onto remaining track', () => {
    const { net, sim, t, s2 } = runningTrain();
    sim.place(t, s2.id, 300, 1);
    sim.update(1 / 30);
    net.removeSegment(s2.id);
    expect(sim.syncTrack()).toEqual([]);
    expect(net.segs.has(t.trail[t.trail.length - 1].seg)).toBe(true);
  });

  it('reports a train when all track is gone', () => {
    const { net, sim, t, s1, s2 } = runningTrain();
    net.removeSegment(s1.id);
    net.removeSegment(s2.id);
    expect(sim.syncTrack()).toEqual([t]);
  });
});

describe('station indexing and walkTrack', () => {
  it('keeps stationAt and stationById synchronized across direct station edits', () => {
    const { net, a, b } = line();
    const st1 = { id: 10, name: 'Alpha', nodeId: a.id, platformSide: 1 as const, length: 120 };
    const st2 = { id: 20, name: 'Beta', nodeId: b.id, platformSide: -1 as const, length: 140 };
    net.stations.push(st1);
    expect(net.stationAt(a.id)).toEqual(st1);
    expect(net.stationById(10)).toEqual(st1);
    net.stations.push(st2);
    expect(net.stationAt(b.id)).toEqual(st2);
    expect(net.stationById(20)).toEqual(st2);
    net.stations = net.stations.filter((s) => s.id !== 10);
    expect(net.stationAt(a.id)).toBeUndefined();
    expect(net.stationById(10)).toBeUndefined();
    expect(net.stationAt(b.id)).toEqual(st2);
  });

  it('walks segments in order and stops on callback return or range', () => {
    const { net, s1, s2 } = line();
    const visited: number[] = [];
    const hit = walkTrack(
      net,
      (_seg, node, side) => net.selected(node, side),
      s1.id,
      1,
      0,
      2000,
      10,
      ({ seg, end }) => {
        visited.push(seg);
        return seg === s2.id ? end : undefined;
      },
    );
    expect(visited).toEqual([s1.id, s2.id]);
    expect(hit).toBeCloseTo(1000, 0);
  });

  it('clears an unacknowledged cab warning once the hazard disappears instead of tripping protection', () => {
    const net = new Network();
    const a = net.addNode(0, 10, 0, 1, 0);
    const b = net.addNode(400, 10, 0, 1, 0);
    const c = net.addNode(800, 10, 0, 1, 0);
    const d = net.addNode(1200, 10, 0, 1, 0);
    const s1 = net.addSegment(a.id, 1, b.id, -1);
    net.addSegment(b.id, 1, c.id, -1);
    net.addSegment(c.id, 1, d.id, -1);
    b.signals[1] = { hold: true };
    c.signals[1] = { hold: false };

    const sim = new Sim(net);
    sim.strict = true;
    const t = new Train(1, 'Manual', [
      { type: 'loco_diesel', flip: false },
      { type: 'coach', flip: false },
    ]);
    t.ai = false;
    sim.trains.push(t);
    sim.place(t, s1.id, 220, 1);
    t.speed = 12;
    sim.interlock();
    sim.update(0.1);
    expect(t.warning).not.toBeNull();
    expect(t.warning!.acknowledged).toBe(false);

    // Signal clears to green before the driver acknowledges.
    b.signals[1].hold = false;
    sim.interlock();
    for (let i = 0; i < 60; i++) sim.update(0.1);
    expect(t.warning).toBeNull();
    expect(t.tripped).toBe(false);
    expect(t.warnTripped).toBe(false);
  });

  it('rolls back full train state when setConsist does not fit', () => {
    const net = new Network();
    const a = net.addNode(0, 10, 0, 1, 0);
    const b = net.addNode(300, 10, 0, 1, 0);
    const s1 = net.addSegment(a.id, 1, b.id, -1);
    const st = { id: net.id(), name: 'Bay', nodeId: b.id, platformSide: 1 as const, length: 120 };
    net.stations.push(st);

    const sim = new Sim(net);
    const blocker = new Train(1, 'Blocker', [{ type: 'loco_diesel', flip: false }]);
    const t = new Train(2, 'Target', [{ type: 'loco_diesel', flip: false }]);
    sim.trains.push(blocker, t);
    sim.place(blocker, s1.id, 160, 1);
    sim.place(t, s1.id, 200, 1);
    t.dwell = 15;
    t.targetStation = st.id;
    t.airBrake = 0.8;

    const err = sim.setConsist(t, [
      { type: 'loco_diesel', flip: false },
      { type: 'coach', flip: false },
      { type: 'coach', flip: false },
      { type: 'coach', flip: false },
    ]);
    expect(err).not.toBeNull();
    expect(t.dwell).toBe(15);
    expect(t.targetStation).toBe(st.id);
    expect(t.airBrake).toBeCloseTo(0.8, 5);
  });

  it('clamps headS when reversing on a short stub so restoreState succeeds', () => {
    const net = new Network();
    const a = net.addNode(0, 10, 0, 1, 0);
    const b = net.addNode(30, 10, 0, 1, 0);
    const s1 = net.addSegment(a.id, 1, b.id, -1);

    const sim = new Sim(net);
    const t = new Train(1, 'Long', [
      { type: 'loco_diesel', flip: false },
      { type: 'coach', flip: false },
      { type: 'coach', flip: false },
    ]);
    sim.trains.push(t);
    sim.place(t, s1.id, 25, 1);
    expect(sim.reverse(t)).toBe(true);
    const len = net.geom.get(t.trail[t.trail.length - 1].seg)!.length;
    expect(t.headS).toBeGreaterThanOrEqual(0);
    expect(t.headS).toBeLessThanOrEqual(len);
    expect(sim.restoreState(t, sim.captureState(t))).toBe(true);
  });

  it('prunes deleted stations from train schedules in syncTrack', () => {
    const net = new Network();
    const a = net.addNode(0, 10, 0, 1, 0);
    const b = net.addNode(300, 10, 0, 1, 0);
    const s1 = net.addSegment(a.id, 1, b.id, -1);
    const st1 = { id: net.id(), name: 'A', nodeId: a.id, platformSide: 1 as const, length: 120 };
    const st2 = { id: net.id(), name: 'B', nodeId: b.id, platformSide: 1 as const, length: 120 };
    net.stations.push(st1, st2);

    const sim = new Sim(net);
    const t = new Train(1, 'Runner', [{ type: 'loco_diesel', flip: false }]);
    t.schedule = [st1.id, st2.id];
    t.times = [3600, 7200];
    t.arrivals = [null, 7100];
    t.turns = [false, true];
    t.schedIdx = 1;
    sim.trains.push(t);
    sim.place(t, s1.id, 100, 1);

    net.stations = net.stations.filter((s) => s.id !== st1.id);
    sim.syncTrack();
    expect(t.schedule).toEqual([st2.id]);
    expect(t.times).toEqual([7200]);
    expect(t.turns).toEqual([true]);
    expect(t.schedIdx).toBe(0);
  });
});
