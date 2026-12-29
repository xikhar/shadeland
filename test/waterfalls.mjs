import assert from 'node:assert/strict';
import test from 'node:test';
import { cascade } from '../src/water/cascade.js';
import createHistory from '../src/world/history.js';
import { TYPES } from '../src/world/scatter.js';

const stream = { width: 3, points: [[-4, 0], [0, 0], [8, 0]] };

test('paint travels forward, accelerates off a ledge and slows in the pool', () => {
  const vertices = cascade(stream, (x) => x < 0 ? 8 : -1, 0);
  const middle = new Map();
  for (const [x, y, , side, time, , kind, dx, dz] of vertices) {
    if (kind === 0 && side === 0) middle.set(x, { x, y, time });
    if (kind > 1) {
      assert.equal(dx, -1);
      assert.ok(Math.abs(dz) < 1e-6);
    }
  }
  const rows = [...middle.values()];
  const speeds = rows.slice(1).map(({ x, y, time }, i) => {
    const prev = rows[i];
    assert.ok(time > prev.time);
    return Math.hypot(x - prev.x, y - prev.y) / (time - prev.time);
  });
  assert.ok(speeds[0] < 2 && Math.max(...speeds) > 8);
  assert.ok(speeds.at(-1) < 2);
});

test('the sheet clears the cliff, splashes on landing and follows the tide', () => {
  const slope = (x) => x < 0 ? 8 : -1;
  const marks = cascade(stream, slope, 1);
  assert.ok(marks.every((v) => v.every(Number.isFinite)));
  assert.ok(marks.some(([x, y]) => x > 1 && y > 5));
  assert.ok(marks.some((v) => v[6] > 1));
  assert.ok(marks.every((v) => v[1] >= 1));
  assert.ok(!cascade(stream, () => 1, 0).some((v) => v[6] > 1));
  assert.deepEqual(cascade({ ...stream, points: [[1, 1], [1, 1]] }, slope, 0), []);
});

test('impact foam opens downstream and scales with brush width', () => {
  const bed = x => x < 0 ? 8 : -1;
  for (const width of [1, 3, 6]) {
    const marks = cascade({ ...stream, width }, bed, 0);
    const foam = marks.filter(v => v[6] === 1 && v[5] === 1);
    const spray = marks.find(v => v[6] > 1);
    assert.ok(foam.length && spray);
    const xs = foam.map(v => v[0]);
    assert.ok((Math.min(...xs) + Math.max(...xs)) / 2 > spray[0]);
    assert.ok(Math.max(...foam.map(v => v[2])) > width);
    assert.ok(foam.every(v => v[1] < .15));
  }
});

test('offshore foam stays level where its edges overlap a rock', () => {
  const bed = (x, z) => Math.abs(z) > 1 ? 4 : -2;
  const foam = cascade(stream, bed, 1).filter(v => v[6] === 1);
  assert.ok(foam.some(([x, , z]) => bed(x, z) > 1));
  assert.ok(foam.every(([, y]) => y >= 1 && y < 1.15));
});

test('water-only edits round-trip without terrain changes; malformed files leave the world intact', async () => {
  const items = Object.fromEntries(TYPES.map((key) => [key, { keys: [], rows: [] }]));
  const ctx = {
    params: { set() {} },
    terrain: {
      heights: new Float32Array(4), base: new Float32Array(4), paint: new Uint8Array(16),
      seed: 1, size: 256, res: 2, paintRes: 2, cell: 1,
      startStroke() {}, rest() {}, flush() {}, touch() {}, generate() {},
    },
    scatter: { items: {}, snapshot: () => ({}), save: () => items, restore() {}, load() {}, populate() {} },
  };
  await createHistory(ctx);
  const { world } = ctx, original = JSON.parse(JSON.stringify(world.save()));
  assert.ok(!('waterfalls' in original));
  world.begin();
  world.waterfalls = [stream];
  world.commit();
  const saved = JSON.parse(JSON.stringify(world.save()));
  world.undo();
  assert.deepEqual(world.waterfalls, []);
  world.redo();
  assert.deepEqual(world.waterfalls, [stream]);
  world.regenerate(2);
  assert.deepEqual(world.waterfalls, []);
  world.load(saved);
  assert.deepEqual(world.waterfalls, [stream]);
  for (const waterfalls of [null, Array(25).fill(stream), [{ ...stream, width: -2 }], [{ ...stream, points: [[0, 0], [999, 1]] }]]) {
    assert.throws(() => world.load({ ...saved, waterfalls }), /bad waterfalls/);
    assert.deepEqual(world.waterfalls, [stream]);
  }
  world.load(original);
  assert.deepEqual(world.waterfalls, []);
});
