import { smoothstep } from '../core/math.js';
import { noise } from './island.js';

// Cut the two reaches of a valley into a seeded ridge field.
export function highlands(terrain, seed) {
  const { heights, paint, res, size, paintRes } = terrain;
  const centre = z => -11 + 8 * Math.sin(z / 10) + 4 * noise(z / 18, 7, seed);
  const peaks = [[-33, -40, 35], [-2, -58, 31], [28, -43, 33], [-55, -12, 22], [18, -15, 20], [-63, 34, 16]];
  const sand = (x, z) => smoothstep(20, 34, x + 7 * noise(x / 24, z / 34, seed)) * smoothstep(-23, -6, z);
  for (let j = 0; j < res; j++) {
    const z = size * ((j + .5) / res - .5), river = centre(z);
    for (let i = 0; i < res; i++) {
      const x = size * ((i + .5) / res - .5), a = noise(x / 21, z / 21, seed);
      const b = noise(x / 8, z / 8, seed + 7), c = noise(x / 3, z / 3, seed);
      const coast = 96 - Math.hypot(x, z * 1.04) + 7 * a + 3 * b;
      const base = 6 + 2.7 * a + .78 * b + .22 * c;
      let ridge = 0;
      for (const [u, v, h] of peaks) {
        const d = Math.hypot(x - u + 3 * a, z - v + 2 * b);
        ridge = Math.max(ridge, h - d * 1.03);
      }
      const rock = ridge + smoothstep(0, 9, ridge) * (4 - 6 * Math.abs(a) - 4 * Math.abs(b) + c);
      let y = base + rock * .87;
      const lake = Math.hypot((x + 12) * .82, z - 3) + 3.3 * a + 1.65 * b + .36 * c;
      y = y * smoothstep(11, 23, lake) + (lake * .45 - 2) * (1 - smoothstep(11, 23, lake));
      const d = Math.abs(x - river), bed = 4.4 + 10 * smoothstep(-21, -48, z) -
        2.5 * smoothstep(18, 26, z) - 1.35 * smoothstep(28, 75, z) - 1.1 * smoothstep(75, 91, z);
      const cut = smoothstep(-44, -35, z) * (1 - smoothstep(2, 10, d));
      const channel = bed + .077 * d * d;
      y += (Math.min(y, channel) - y) * cut;
      // Grade both reaches down to the lake and sea without filling the basin.
      y += (channel - y) * cut * (1 - smoothstep(2, 4, d)) * smoothstep(10, 14, Math.abs(z - 3)) * smoothstep(0, 5, coast);
      y += (5.8 - y) * sand(x, z) * .65;
      heights[j * res + i] = Math.min(y, coast * .68);
    }
  }
  paint.fill(0);
  for (let j = 0; j < paintRes; j++) for (let i = 0; i < paintRes; i++) {
    const x = size * ((i + .5) / paintRes - .5), z = size * ((j + .5) / paintRes - .5);
    paint[(j * paintRes + i) * 4] = 255 * sand(x, z);
  }
}

// Integral image of the sand cover. Narrow beaches stay flat. Applying only
// the change in cover lets successive brush strokes join without piling up.
function cover(paint, n) {
  const stride = n + 1, sums = new Uint32Array(stride * stride);
  for (let j = 0; j < n; j++) {
    let row = 0;
    for (let i = 0; i < n; i++) {
      row += paint[(j * n + i) * 4];
      sums[(j + 1) * stride + i + 1] = sums[j * stride + i + 1] + row;
    }
  }
  return (i, j, r) => {
    const x = Math.max(0, i - r), y = Math.max(0, j - r) * stride;
    const a = Math.min(n, i + r), b = Math.min(n, j + r) * stride;
    return smoothstep(.36, .91, (sums[b + a] - sums[b + x] - sums[y + a] + sums[y + x]) / (4 * r * r * 255));
  };
}

export function dunes(terrain, azimuth, previous) {
  const { paint, paintRes: n, heights, res, size, seed } = terrain;
  const current = cover(paint, n), old = previous && cover(previous, n);
  const angle = azimuth * Math.PI / 180, a = Math.cos(angle), b = Math.sin(angle);
  const r = Math.max(1, Math.round(6 * n / size));
  const [x0, z0, x1, z1] = previous && terrain.edited || [0, 0, res, res];
  const pad = Math.ceil((r + 1) * res / n);
  const left = Math.max(0, x0 - pad), top = Math.max(0, z0 - pad);
  const right = Math.min(res, x1 + pad), bottom = Math.min(res, z1 + pad);
  let changed = false;
  for (let j = top; j < bottom; j++) for (let i = left; i < right; i++) {
    const k = j * res + i, h = heights[k];
    if (h < 1) continue;
    const u = Math.floor(i * n / res), v = Math.floor(j * n / res);
    const amount = current(u, v, r) - (old ? old(u, v, r) : 0);
    if (!amount) continue;
    changed = true;
    const x = size * ((i + .5) / res - .5), z = size * ((j + .5) / res - .5);
    const along = a * x + b * z, cross = a * z - b * x;
    const warp = noise(along / 30, cross / 16, seed);
    const phase = along * .46 + 2.3 * warp + .6 * Math.sin(cross * .17);
    const ridge = Math.sin(phase) - .31 * Math.sin(2 * phase);
    heights[k] += amount * smoothstep(1, 4, h) * (1.7 + 1.95 * ridge + .68 * warp);
  }
  if (previous && changed) terrain.limitRelief(left, top, right, bottom);
}

// Priority flood from the perimeter. The lowest pass into each hollow is
// its spill level; reverse visitation order accumulates rain into outlets.
export function drainage(h, n) {
  const count = n * n, level = h.slice(), parent = new Int32Array(count).fill(-2);
  const order = new Int32Array(count), rain = new Uint32Array(count).fill(1), heap = [];
  function push(i, from) {
    if (parent[i] !== -2) return;
    parent[i] = from;
    if (from >= 0) level[i] = Math.max(h[i], level[from]);
    let k = heap.length;
    while (k && level[heap[(k - 1) >> 1]] > level[i]) {
      heap[k] = heap[(k - 1) >> 1];
      k = (k - 1) >> 1;
    }
    heap[k] = i;
  }
  for (let i = 0; i < n; i++) {
    push(i, -1); push(count - n + i, -1); push(i * n, -1); push(i * n + n - 1, -1);
  }
  for (let k = 0; k < count; k++) {
    const p = order[k] = heap[0], last = heap.pop();
    if (heap.length) {
      let i = 0;
      while (2 * i + 1 < heap.length) {
        let child = 2 * i + 1;
        if (child + 1 < heap.length && level[heap[child + 1]] < level[heap[child]]) child++;
        if (level[heap[child]] >= level[last]) break;
        heap[i] = heap[child];
        i = child;
      }
      heap[i] = last;
    }
    if (p % n) push(p - 1, p);
    if (p % n < n - 1) push(p + 1, p);
    if (p >= n) push(p - n, p);
    if (p + n < count) push(p + n, p);
  }
  for (let k = count - 1; k >= 0; k--) {
    const i = order[k];
    if (parent[i] >= 0) rain[parent[i]] += rain[i];
  }
  return { level, parent, rain };
}

export function survey(terrain) {
  const n = terrain.size, h = new Float32Array(n * n);
  for (let i = 0; i < h.length; i++) h[i] = terrain.heightAt(i % n - n / 2 + .5, Math.floor(i / n) - n / 2 + .5);
  return { n, h, ...drainage(h, n) };
}

// Keep connected basins with an appreciable catchment, not every dent
// between two brush dabs. Dry sand does not retain standing water.
export function basins(terrain) {
  const map = survey(terrain), { n, h, level } = map;
  const wet = new Uint8Array(h.length), open = new Int32Array(h.length);
  const k = terrain.paintRes / n;
  for (let i = 0; i < h.length; i++) {
    const x = Math.floor((i % n + .5) * k), z = Math.floor((Math.floor(i / n) + .5) * k);
    if (level[i] > h[i] + .02 && terrain.paint[4 * (z * terrain.paintRes + x)] < 110) wet[i] = 1;
  }
  for (let i = 0; i < h.length; i++) {
    if (wet[i] !== 1) continue;
    let end = 1, depth = 0;
    open[0] = i;
    wet[i] = 2;
    for (let j = 0; j < end; j++) {
      const p = open[j];
      depth = Math.max(depth, level[p] - h[p]);
      // Perimeter cells are always dry outlets.
      for (const q of [p - n, p + n, p - 1, p + 1]) if (wet[q] === 1) {
        wet[q] = 2;
        open[end++] = q;
      }
    }
    if (depth < 1.25 || end < 60) for (let j = 0; j < end; j++) wet[open[j]] = 0;
  }
  return { ...map, wet };
}

export function erode(terrain, tide) {
  const { n, h, level, parent, rain } = survey(terrain);
  const { heights, res } = terrain, k = res / n;
  for (let i = 0; i < h.length; i++) {
    const j = parent[i];
    if (j < 0 || h[i] <= tide || level[i] > h[i] || rain[i] < 4) continue;
    const drop = h[i] - level[j];
    const depth = Math.min(.72, .044 * Math.sqrt(rain[i]) * Math.sqrt(drop));
    const x = (i % n + .5) * k, z = (Math.floor(i / n) + .5) * k;
    for (let b = -k; b < k; b++) for (let a = -k; a < k; a++) {
      const d = ((a + .5) ** 2 + (b + .5) ** 2) / (k * k);
      const index = (z + b) * res + x + a;
      if (d < 1 && heights[index] > tide) heights[index] = Math.max(tide, heights[index] - depth * (1 - d) ** 2);
    }
  }
}
