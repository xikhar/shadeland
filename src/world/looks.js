// Hour and weather as paint. The island is painted in the colours of a clear noon; an hour is a set of tints laid over
// that painting: one for whatever the sun reaches, one for the shade, one for the sea, and a sky of its own. At noon in
// clear weather every tint is neutral, so the picture is the original one.
import { clamp, lerp, mix3, smoothstep } from '../core/math.js';

const NOON = {
  sun: [1, 1, 1], shade: [1, 1, 1], sea: [1, 1, 1], foam: [1, 1, 1], cloud: [1, 1, 1],
  rim: [0.915, 0.93, 0.905], low: [0.6, 0.795, 0.895], high: [0.32, 0.57, 0.8], own: 0, air: [0.8, 0.86, 0.87], glow: [0, 0, 0], dark: 0, stars: 0,
};
const NIGHT = {
  sun: [0.36, 0.44, 0.66], shade: [0.2, 0.25, 0.4], sea: [0.24, 0.32, 0.44], foam: [0.44, 0.53, 0.72], cloud: [0.25, 0.31, 0.5],
  rim: [0.22, 0.3, 0.48], low: [0.115, 0.17, 0.345], high: [0.045, 0.07, 0.19], own: 1, air: [0.15, 0.21, 0.37], glow: [0.42, 0.5, 0.66], dark: 1, stars: 1,
};
// `own`: how far the sky leaves the noon wash for the three colours of this hour (rim, low, high). `glow`: light the sun or moon lays
// on the water and the air around it. `dark`: how far the day is gone.
const HOURS = [
  [0, NIGHT],
  [4.6, NIGHT],
  [5.7, { sun: [0.66, 0.56, 0.7], shade: [0.5, 0.5, 0.68], sea: [0.52, 0.58, 0.74], foam: [0.78, 0.72, 0.84], cloud: [0.78, 0.6, 0.68], rim: [0.98, 0.7, 0.6], low: [0.62, 0.55, 0.68], high: [0.24, 0.33, 0.56], own: 1, air: [0.6, 0.54, 0.66], glow: [0.5, 0.26, 0.16], dark: 0.75, stars: 0.12 }],
  [6.8, { sun: [1.02, 0.86, 0.76], shade: [0.84, 0.8, 0.92], sea: [0.96, 0.88, 0.9], foam: [1, 0.93, 0.89], cloud: [1, 0.87, 0.82], rim: [1, 0.86, 0.72], low: [0.86, 0.8, 0.8], high: [0.4, 0.58, 0.77], own: 1, air: [0.9, 0.8, 0.77], glow: [0.7, 0.44, 0.22], dark: 0.1, stars: 0 }],
  [9, NOON],
  [15.2, NOON],
  [17.2, { sun: [1.1, 0.92, 0.68], shade: [0.86, 0.76, 0.84], sea: [1.04, 0.93, 0.82], foam: [1.03, 0.95, 0.82], cloud: [1.02, 0.9, 0.74], rim: [1, 0.88, 0.64], low: [0.9, 0.82, 0.72], high: [0.36, 0.56, 0.74], own: 1, air: [0.96, 0.84, 0.66], glow: [0.9, 0.6, 0.26], dark: 0, stars: 0 }],
  [18.5, { sun: [1.12, 0.72, 0.5], shade: [0.7, 0.56, 0.72], sea: [0.98, 0.7, 0.72], foam: [1.04, 0.8, 0.68], cloud: [1.05, 0.68, 0.54], rim: [1.03, 0.7, 0.4], low: [0.94, 0.56, 0.46], high: [0.34, 0.38, 0.6], own: 1, air: [0.92, 0.6, 0.5], glow: [1, 0.5, 0.18], dark: 0.55, stars: 0 }],
  [19.5, { sun: [0.56, 0.5, 0.66], shade: [0.42, 0.44, 0.64], sea: [0.44, 0.48, 0.64], foam: [0.68, 0.64, 0.8], cloud: [0.62, 0.45, 0.56], rim: [0.95, 0.58, 0.42], low: [0.5, 0.42, 0.58], high: [0.14, 0.21, 0.44], own: 1, air: [0.44, 0.42, 0.6], glow: [0.5, 0.24, 0.14], dark: 1, stars: 0.2 }],
  [21, NIGHT],
  [24, NIGHT],
];

const blend = (a, b, t) => Object.fromEntries(Object.keys(a).map((k) => [k, Array.isArray(a[k]) ? mix3(a[k], b[k], t) : lerp(a[k], b[k], t)]));
const grey = (c, k) => mix3(c, Array(3).fill(c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11), k);
const wrap = (h) => ((h % 24) + 24) % 24;
const turn = (deg) => ((deg % 360) + 360) % 360;

/** Everything the shaders need to know about the light at `hour` (0..24) under `overcast` (0..1): a lid of rain cloud. */
export function lightAt(hour, overcast = 0) {
  const h = wrap(hour);
  let k = 1;
  while (HOURS[k][0] < h) k++;
  const [t0, a] = HOURS[k - 1], [t1, b] = HOURS[k], light = a === b ? { ...a } : blend(a, b, smoothstep(t0, t1, h));
  if (!overcast) return light;
  // Under a lid of cloud sun and shade draw together and everything loses its colour to slate.
  const slate = [0.88, 0.95, 1.02], dim = lerp(1, 0.6, overcast), day = clamp((light.sun[0] + light.sun[1] + light.sun[2]) / 3);
  const wet = (c, share) => mix3(c, grey(c, 0.5).map((v, i) => v * slate[i] * dim), share * overcast);
  light.sun = wet(mix3(light.sun, light.shade, 0.35 * overcast).map((v) => v * lerp(1, 0.9, overcast)), 1);
  light.shade = wet(light.shade, 0.9);
  light.sea = wet(light.sea, 1);
  light.foam = wet(light.foam, 0.5);
  light.cloud = wet(light.cloud, 1);
  const lid = [[0.62, 0.68, 0.72], [0.43, 0.49, 0.56], [0.27, 0.33, 0.41]].map((c) => c.map((v) => v * lerp(0.22, 1, day)));
  ['rim', 'low', 'high'].forEach((key, i) => (light[key] = mix3(light[key], lid[i], overcast)));
  light.own = Math.max(light.own, overcast);
  light.air = mix3(light.air, lid[0].map((v) => v * 0.92), overcast);
  light.glow = light.glow.map((v) => v * (1 - overcast));
  light.stars *= 1 - overcast;
  return light;
}

const DAWN = 5.6, DUSK = 19.4;
/**
 * Where the sun, or from dusk to dawn the moon, stands at an hour: [azimuth, elevation] in degrees. Noon is the painter's own
 * light. The moon takes over where the sun goes down and returns to where it will rise, so shadows never jump.
 */
export function sunAt(hour) {
  const h = wrap(hour), day = (t) => { const u = (t - 12) / 7.4; return [312 + 62 * u, Math.max(12, 54 - 46 * u * u)]; };
  if (h >= DAWN && h <= DUSK) return [turn(day(h)[0]), day(h)[1]];
  const w = ((h < 12 ? h + 24 : h) - DUSK) / (DAWN + 24 - DUSK), [a0, e0] = day(DUSK), [a1, e1] = day(DAWN);
  return [turn(lerp(a0, a1, smoothstep(0, 1, w))), lerp(e0, e1, w) + 28 * Math.sin(w * Math.PI)];
}

/** Brightness of a lightning flash at time `t` (s): a double stroke every few seconds, the same in every run. */
export function flashAt(t, rain) {
  if (rain < 0.75) return 0;
  const cell = Math.floor(t / 6.5), r = Math.abs(Math.sin(cell * 127.1 + 3.7) * 43758.5453) % 1, at = t - cell * 6.5 - 1.2 - 3.4 * r;
  const stroke = (d) => (d < 0 ? 0 : Math.exp(-d * 11));
  return clamp((stroke(at) * 0.7 + stroke(at - 0.17)) * smoothstep(0.75, 1, rain));
}

/**
 * Looks: whole decisions about how the island is seen, one press each. `from` places the light against the camera, in degrees:
 * 0 shines into the lens from behind the scene, 180 comes over the shoulder. `set` are sliders; those a look does not name go
 * back to their start, so looks never add up. `swatch` colours the card until its picture is drawn: sky, light, land.
 */
export const LOOKS = {
  painted: { name: 'Noon', about: 'The island as it was painted: clear light, turquoise water', set: {}, swatch: ['#9cd0e4', '#fbf3e2', '#7dac45'] },
  dawn: { name: 'Rose dawn', about: 'First light, a pink rim and a thin mist', from: -52, height: 16, set: { hour: 6.4, mist: 0.3, clouds: 1.3, wind: 0.6, waveSize: 0.8 }, swatch: ['#f3b7a2', '#ffe1c8', '#8a9a78'] },
  golden: { name: 'Golden hour', about: 'A low sun behind the scene: honey light, violet shade', from: -38, height: 20, set: { hour: 17.4, clouds: 1.2, mist: 0.12 }, swatch: ['#f4cf86', '#ffe9b4', '#9a8f45'] },
  sunset: { name: 'Sunset', about: 'The sky on fire, the land in plum shade', from: -24, height: 13, set: { hour: 18.5, clouds: 1.6, mist: 0.1 }, swatch: ['#ef8a5a', '#ffc07a', '#5b4a66'] },
  blue: { name: 'Blue hour', about: 'Just after sunset: deep blue and a last orange rim', from: -40, height: 24, set: { hour: 19.55, clouds: 1.1, waveSize: 0.8, wind: 0.7 }, swatch: ['#40508c', '#f0935f', '#26344f'] },
  night: { name: 'Moonlight', about: 'Cool moonlight, stars and a bright road on the sea', from: 25, height: 34, set: { hour: 22.5, clouds: 0.7, waveSize: 0.75, wind: 0.6 }, swatch: ['#1a2547', '#8fa3d8', '#24304a'] },
  mist: { name: 'Sea mist', about: 'Mist on the water, the far shore fading out', from: 70, height: 28, set: { hour: 7.6, mist: 0.9, waveSize: 0.55, wind: 0.4 }, swatch: ['#dcdad0', '#fff3d8', '#93a487'] },
  storm: { name: 'Storm', about: 'Driving rain, high surf, wind in the palms, lightning', from: 100, height: 44, set: { hour: 14, rain: 1, mist: 0.22, clouds: 2, wind: 2.3, waveSize: 1.8, breakers: 1.6, foam: 1.5, wavePeriod: 4.4, clarity: 0.75, caustics: 0.2 }, swatch: ['#5a6672', '#c4ced6', '#43563c'] },
};
/** Sliders a look decides. `hour` comes first: moving it moves the sun, which the look then places itself. */
export const LIGHT_KEYS = ['hour', 'mist', 'rain', 'sunAzimuth', 'sunElevation', 'clouds', 'wind', 'waveSize', 'wavePeriod', 'breakers', 'foam', 'caustics', 'clarity'];

/** The slider values of a look for a camera that faces `yaw` degrees. */
export function lookValues(id, yaw, schema) {
  const look = LOOKS[id], values = Object.fromEntries(LIGHT_KEYS.map((key) => [key, schema[key].value]));
  Object.assign(values, look.set);
  // The camera looks toward -Z turned by yaw; azimuth 0 is -Z as well and grows the other way round.
  if (look.from !== undefined) Object.assign(values, { sunAzimuth: Math.round(turn(look.from - yaw)), sunElevation: look.height });
  return values;
}
