import './core/chunks.js';
import { Camera, VIEWS } from './core/camera.js';
import { FrameBlock } from './core/frame.js';
import { blit, createTexture, Program, setState, Target } from './core/gl.js';
import { clamp, lerp, mat4, rad, smoothstep } from './core/math.js';
import { createParams } from './core/params.js';
import { guardContext, guardReload, rescue, withoutWebGL } from './core/rescue.js';
import { buildTextures } from './core/textures.js';
import beach from './props/beach.js';
import fish from './props/fish.js';
import grass from './props/grass.js';
import palms from './props/palms.js';
import rocks from './props/rocks.js';
import trees from './props/trees.js';
import post from './render/post.js';
import sky from './render/sky.js';
import surface from './render/terrain.js';
import editor from './ui/editor.js';
import caustics from './water/caustics.js';
import foam from './water/foam.js';
import ripples from './water/ripples.js';
import shore from './water/shore.js';
import spray from './water/spray.js';
import swash from './water/swash.js';
import water from './water/water.js';
import history from './world/history.js';
import { flashAt, lightAt, sunAt } from './world/looks.js';
import scatter from './world/scatter.js';
import { SEABED, SIZE, RES, Terrain } from './world/terrain.js';

// Effects the island can do without, should they crash the graphics driver.
const OPTIONAL = new Set(['ripples', 'rocks', 'palms', 'trees', 'grass', 'beach', 'fish', 'sky', 'spray']);
// Creation order, and the order in which hooks run within a frame.
const MODULES = { scatter, history, shore, swash, foam, caustics, ripples, terrain: surface, rocks, palms, trees, grass, beach, fish, sky, water, spray, post, editor };
const SHADOW_RES = 2048;

const query = Object.fromEntries(new URLSearchParams(location.search));
const queryNumber = (key, fallback, min, max) => {
  const v = parseFloat(query[key]);
  return Number.isFinite(v) ? clamp(v, min, max) : fallback;
};
const canvas = document.getElementById('view'), veil = document.getElementById('veil');
const api = (window.__sw = { ready: false, errors: [], frozen: query.freeze === '1' });

function report(where, error) {
  const text = `${where}: ${error?.stack || error}`;
  api.errors.push(text);
  console.error(text);
}

const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, powerPreference: 'high-performance' });
if (!gl || !gl.getExtension('EXT_color_buffer_float')) {
  withoutWebGL(veil);
  throw new Error('WebGL 2 with float render targets is required');
}
gl.getExtension('EXT_float_blend');

const programs = new Map();
const screens = {}; // options of the screen-sized render targets, by name
const shared = {};
const ctx = {
  gl,
  canvas,
  shared, // textures bound automatically by sampler name in every program
  params: createParams(query),
  frame: new FrameBlock(gl),
  camera: new Camera(),
  linearFloat: !!gl.getExtension('OES_texture_float_linear'), // without it only 16-bit float textures can be filtered
  targets: {},
  modules: {},
  objectsDirty: true, // set when rocks change; the object map is redrawn and objectVersion advances
  objectVersion: 0,
  afterFrame: null, // called once, right after the next picture is finished and still readable
  fixed: null, // [width, height] in pixels while a picture of a set size is drawn
  direct: null, // moves the camera before every live frame while a film plays
  directed: false, // true while a film has the camera
  held: false, // true while a recording draws the frames itself
  time: queryNumber('t', 0, 0, 1e6),
  beat: 0, // wave periods elapsed
  dt: 0,
  sun: [0, 1, 0],
  /** A render target as large as the picture, which follows its size from then on. Kept as `ctx.targets[name]`. */
  screenTarget(name, options) {
    screens[name] = options;
    resize();
    return ctx.targets[name];
  },
  /** Compiled program, cached by name and defines. */
  program(name, vs, fs, defines) {
    const key = name + JSON.stringify(defines || {});
    if (!programs.has(key)) programs.set(key, new Program(gl, name, vs, fs, shared, defines));
    return programs.get(key);
  },
};
api.ctx = ctx;
// The hour takes the sun with it; whoever wants it elsewhere sets the sun afterwards.
ctx.params.on((key, hour) => {
  if (key !== 'hour') return;
  const [azimuth, elevation] = sunAt(hour);
  ctx.params.set('sunAzimuth', azimuth);
  ctx.params.set('sunElevation', elevation);
});

shared._fallback = createTexture(gl, { w: 1, h: 1, format: 'rgba8', data: new Uint8Array([0, 0, 0, 0]) });
shared._shadowFallback = createTexture(gl, { w: 1, h: 1, format: 'depth32f', data: new Float32Array([1]), compare: true });

const shadow = new Target(gl, { w: SHADOW_RES, h: SHADOW_RES, color: [], depth: 'texture' });
gl.bindTexture(gl.TEXTURE_2D, shadow.depth);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
shared.uShadowTex = shadow.depth;

// Rock tops seen from straight above (metres, -100 where empty); shore and foam read it.
const objectMap = new Target(gl, { w: RES, h: RES, color: ['r16f'], depth: 'buffer' });
shared.uObjTex = objectMap.color[0];

// The painted look is soft, so very dense screens are rendered below native resolution, and slower
// GPUs step further down until the frame rate holds.
const PIXEL_BUDGET = 3.4e6;
let pixelLimit = 6e6;
const SIDE_LIMIT = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), ...gl.getParameter(gl.MAX_VIEWPORT_DIMS));
const STEPS = [1, 0.86, 0.74, 0.62, 0.5];
let sharpen = 1; // above 1 where a fast GPU drives a screen of ordinary density; see `timed`
let step = 0, slowFrames = 0, fastFrames = 0, patience = 240;
function adapt(ms) {
  // Very slow frames count for more, but a single hitch (a hidden tab, a stalled disk) is not enough.
  slowFrames = ms > 23 ? slowFrames + (ms > 90 ? 7 : 1) : Math.max(0, slowFrames - 2);
  fastFrames = ms < 18 ? fastFrames + 1 : 0;
  if (slowFrames > 24 && step < STEPS.length - 1) {
    step++;
    slowFrames = fastFrames = 0;
    patience *= 2; // each failure makes the next upgrade attempt rarer
  } else if (fastFrames > patience && step > 0) {
    step--;
    fastFrames = 0;
  }
}

const { targets } = ctx;
function resize() {
  const [cw, ch] = ctx.fixed || [Math.max(1, canvas.clientWidth), Math.max(1, canvas.clientHeight)];
  const native = Math.min(devicePixelRatio * sharpen, 2, Math.sqrt(PIXEL_BUDGET / (cw * ch)));
  const wanted = queryNumber('dpr', native * STEPS[step], 0.25, 4) * ctx.params.resolution;
  const scale = ctx.fixed ? 1 : Math.min(wanted, SIDE_LIMIT / Math.max(cw, ch), Math.sqrt(pixelLimit / (cw * ch)));
  const w = Math.max(2, Math.floor(cw * scale)), h = Math.max(2, Math.floor(ch * scale));
  if (Object.keys(screens).every((name) => targets[name]?.w === w && targets[name].h === h)) return;
  if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h];
  try {
    for (const name in screens) {
      if (targets[name]) targets[name].resize(w, h);
      else targets[name] = new Target(gl, { ...screens[name], w, h });
    }
  } catch (e) {
    // Graphics memory ran out: come back smaller and stay there.
    if (w * h < 2e5) throw e;
    pixelLimit = w * h * 0.6;
    for (const t of Object.values(targets)) t.dispose();
    resize();
  }
}

const shadowView = mat4.create(), shadowProj = mat4.create(), shadowMat = mat4.create();
const BIAS = new Float32Array([0.5, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 0.5, 0, 0.5, 0.5, 0.5, 1]);

function fillFrame() {
  const { frame, camera, params } = ctx;
  const { w, h } = targets.gbuffer;
  const az = rad(params.sunAzimuth), el = rad(params.sunElevation);
  const sun = (ctx.sun = [Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)]);
  const focus = camera.pose.target;

  // Orthographic sun view around the focus, snapped to whole texels so shadows do not crawl.
  const radius = Math.min(150, Math.max(13, camera.pose.dist * 0.78));
  const texel = (2 * radius) / SHADOW_RES;
  const up = Math.abs(sun[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0];
  mat4.lookAt(shadowView, [focus[0] + sun[0] * 200, focus[1] + sun[1] * 200, focus[2] + sun[2] * 200], focus, up);
  shadowView[12] = Math.round(shadowView[12] / texel) * texel;
  shadowView[13] = Math.round(shadowView[13] / texel) * texel;
  mat4.ortho(shadowProj, -radius, radius, -radius, radius, 20, 400);
  mat4.multiply(shadowMat, shadowProj, shadowView);
  mat4.multiply(shadowMat, BIAS, shadowMat);

  frame.set('uView', camera.view);
  frame.set('uProj', camera.proj);
  frame.set('uViewProj', camera.viewProj);
  frame.set('uInvViewProj', camera.invViewProj);
  frame.set('uShadowMat', shadowMat);
  frame.set('uCamPos', [...camera.eye, ctx.time]);
  frame.set('uCamFwd', [...camera.fwd, camera.tanHalf]);
  frame.set('uFocus', [...focus, camera.pose.dist]);
  frame.set('uScreen', [w, h, 1 / w, 1 / h]);
  frame.set('uLens', [camera.near, camera.far, camera.aspect, (2 * camera.pose.dist * camera.tanHalf) / h]);
  frame.set('uSun', [...sun, texel]);
  const low = 1 - smoothstep(14, 46, params.sunElevation);
  frame.set('uSunCol', [1.02, 1 - 0.09 * low, 0.965 - 0.27 * low, 1]);
  frame.set('uShadeCol', [0.7 - 0.06 * low, 0.72 - 0.08 * low, 0.88 - 0.04 * low, 1]);
  const gust = 0.75 + 0.25 * Math.sin(ctx.time * 0.31) + 0.2 * Math.sin(ctx.time * 0.83 + 1.7);
  frame.set('uWind', [0.83, 0.56, params.wind * gust, ctx.time * 0.9]);
  // Seen from afar, waves and foam are drawn larger, as a painter would.
  const zoom = smoothstep(24, 170, camera.pose.dist);
  frame.set('uWave', [params.tide, params.wavePeriod, 0.3 * params.waveSize * (1 + 0.7 * zoom), 0.42 * params.breakers * params.waveSize]);
  frame.set('uBeat', [ctx.beat, 0, 0, 0]);
  frame.set('uPaint', [params.ink, params.wash, params.grain, zoom]);
  frame.set('uWorld', [SIZE, 1 / SIZE, RES, SEABED]);
  const light = (ctx.light = lightAt(params.hour, params.rain)), other = params.mist > 0 || params.rain > 0 || light.own > 0 ? 1 : 0;
  const night = smoothstep(19.1, 20.2, params.hour) + 1 - smoothstep(4.4, 5.6, params.hour);
  // The net of light on the sea floor goes out with the sun.
  frame.set('uSea', [params.foam, params.caustics * lerp(1, 0.15, Math.max(light.dark, params.rain)), params.clarity, params.clouds]);
  frame.set('uSunTint', [...light.sun, other]);
  frame.set('uShadeTint', [...light.shade, 0]);
  frame.set('uSeaTint', [...light.sea, light.stars]);
  frame.set('uFoamTint', [...light.foam, flashAt(ctx.time, params.rain)]);
  frame.set('uCloudTint', [...light.cloud, params.rain]);
  frame.set('uSkyRim', [...light.rim, light.own]);
  frame.set('uSkyLow', [...light.low, night]);
  frame.set('uSkyHigh', [...light.high, 0]);
  frame.set('uAir', [...light.air, params.mist]);
  frame.set('uGlow', [...light.glow, 0]);
  frame.upload();
}

const live = [];
function* each(hook, arg) {
  for (const m of live) {
    if (!m[hook]) continue;
    try {
      m[hook](arg);
    } catch (e) {
      report(`${m.name}.${hook}`, e);
      m[hook] = null;
    }
    yield m.name;
  }
}

/** Draws one frame. It pauses after every pass and names it, so that the first frames can be spread out while the drivers warm up. */
function* passes(dt) {
  resize();
  ctx.dt = dt;
  ctx.camera.update(dt, targets.gbuffer.w / targets.gbuffer.h, (x, z) => Math.max(ctx.terrain.heightAt(x, z), ctx.params.tide));
  fillFrame();
  ctx.terrain.flush();
  yield* each('update', dt);
  if (ctx.objectsDirty) {
    ctx.objectsDirty = false;
    ctx.objectVersion++;
    objectMap.bind();
    setState(gl);
    gl.clearColor(-100, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    yield* each('drawObjectMap');
  }
  yield* each('prepass', dt);

  shadow.bind();
  setState(gl, { offset: [1.6, 3] });
  gl.clearDepth(1);
  gl.clear(gl.DEPTH_BUFFER_BIT);
  yield* each('drawShadow');

  targets.gbuffer.bind();
  setState(gl);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  yield* each('drawOpaque');
  targets.gbuffer.resolve();

  targets.scene.bind();
  yield* each('drawInk');
  blit(gl, targets.scene, targets.comp);
  blit(gl, targets.gbuffer, targets.comp, { color: false, depth: true });
  targets.comp.bind();
  yield* each('drawWater');
  yield* each('drawOverlay');

  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, 0, canvas.width, canvas.height);
  yield* each('drawFinal');
}

function render(dt) {
  for (const _ of passes(dt));
}

const timer = gl.getExtension('EXT_disjoint_timer_query_webgl2');
/** Times the first frames on the GPU and turns what is left of a frame into a sharper picture. */
const trial = { waiting: timer ? [] : null, times: [] };
function timed(draw) {
  const { waiting, times } = trial;
  if (!waiting) return draw();
  const q = gl.createQuery();
  gl.beginQuery(timer.TIME_ELAPSED_EXT, q);
  draw();
  gl.endQuery(timer.TIME_ELAPSED_EXT);
  waiting.push(q);
  while (waiting.length && gl.getQueryParameter(waiting[0], gl.QUERY_RESULT_AVAILABLE)) {
    times.push(gl.getQueryParameter(waiting[0], gl.QUERY_RESULT) / 1e6);
    gl.deleteQuery(waiting.shift());
  }
  if (times.length < 24) return;
  // Six milliseconds leave room for views that cost twice as much as the opening one.
  sharpen = clamp(Math.sqrt(6 / Math.max(times.sort((a, b) => a - b)[12], 0.1)), 1, 1.5);
  waiting.forEach((w) => gl.deleteQuery(w));
  trial.waiting = null;
}

async function boot() {
  buildTextures(ctx);
  ctx.terrain = new Terrain(ctx, Math.round(queryNumber('seed', 1, 1, 1e9)));
  ctx.beat = ctx.time / ctx.params.wavePeriod;
  // Opaque pass (painted colour + info), then ink-outlined scene, then scene + water.
  ctx.screenTarget('gbuffer', { color: ['rgba16f', 'rgba8'], depth: 'texture', samples: 4 });
  ctx.screenTarget('scene', { color: ['rgba16f'] });
  ctx.screenTarget('comp', { color: ['rgba16f'], depth: 'texture' });
  ctx.camera.terrain = ctx.terrain;
  ctx.camera.aspect = targets.gbuffer.w / targets.gbuffer.h;
  ctx.camera.set(Object.hasOwn(VIEWS, query.view ?? '') ? query.view : 'hero', true);
  ctx.camera.update(0, targets.gbuffer.w / targets.gbuffer.h, null);
  fillFrame();
  for (const [id, create] of Object.entries(MODULES)) {
    // One effect failing on an unusual GPU must not take the island down with it.
    try {
      const m = await create(ctx);
      ctx.modules[m.name] = m;
      if (rescue.skip.includes(m.name)) console.warn(`${m.name} is left out: this graphics driver crashed on it`);
      else live.push(m);
    } catch (e) {
      report(`create ${id}`, e);
    }
  }
  await warmUp();
}

let suspect = null; // the effect that was being drawn for the first time when the context died
guardContext(canvas, veil, () => {
  api.frozen = true;
  return { suspect, ...(api.ready ? { pose: ctx.camera.goal, world: ctx.world.save() } : { pose: rescue.pose, world: rescue.world }) };
});

guardReload(() => api.ready && !api.frozen && { pose: ctx.camera.goal, world: ctx.world.save() });

// A turn of the event loop. Unlike timers, messages are not held back while the tab is in the background.
const turns = new MessageChannel();
const turn = () => new Promise((r) => {
  turns.port1.onmessage = r;
  turns.port2.postMessage(0);
});

/** Resolves once the GPU has worked through everything sent so far. */
async function gpuIdle() {
  const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  gl.flush();
  do await turn(); while (gl.clientWaitSync(fence, 0, 0) === gl.TIMEOUT_EXPIRED);
  gl.deleteSync(fence);
}

/**
 * Some drivers compile a shader only when something is first drawn with it, for seconds on Direct3D. Everything is
 * therefore drawn once behind the veil, in small portions so that the browser never takes the page for frozen.
 */
async function warmUp() {
  const all = [...programs.values()];
  for (let left = all.length; left; left = all.filter((p) => !p.done).length) {
    veil.textContent = `Mixing the paints… ${Math.round((1 - left / all.length) * 100)} %`;
    await new Promise((r) => setTimeout(r, 30));
  }
  veil.textContent = 'Painting the island…';
  const home = structuredClone(ctx.camera.pose);
  for (const view of ['island', 'cliffs', 'low', 'beach', home]) {
    ctx.camera.set(view, true);
    for (const name of passes(0)) {
      if (view !== 'island') continue; // the first view meets nearly every shader, so only that one goes step by step
      await gpuIdle();
      if (!gl.isContextLost()) continue;
      if (OPTIONAL.has(name)) suspect = name;
      return new Promise(() => {}); // the page is about to start afresh
    }
    await gpuIdle();
  }
}

/** After a reload or a crash: the same island and view, at a lower resolution when it keeps crashing. */
function restore() {
  step = Math.min(rescue.tries >> 1, STEPS.length - 1);
  try {
    if (rescue.world) ctx.world.load(rescue.world);
    if (rescue.pose) ctx.camera.set(rescue.pose, true);
  } catch (e) {
    report('restore', e);
  }
}

let last = 0;
function loop(now) {
  requestAnimationFrame(loop);
  const ms = now - last, dt = Math.min(ms / 1000, 0.1);
  last = now;
  if (api.frozen || ctx.held) return;
  adapt(ms);
  ctx.direct?.(dt);
  ctx.time += dt;
  ctx.beat += dt / ctx.params.wavePeriod;
  timed(() => render(dt));
  const { afterFrame } = ctx;
  ctx.afterFrame = null;
  afterFrame?.();
}

/**
 * Deterministic still for tests: freezes the clock at `t`, jumps to `view` (name or pose) and renders.
 * `warm` seconds are simulated first so stateful effects settle.
 */
api.shot = ({ view, t = ctx.time, warm = 0, params = {} } = {}) => {
  api.frozen = true;
  for (const k in params) ctx.params.set(k, params[k]);
  if (view) ctx.camera.set(view, true);
  const steps = Math.round(warm * 60);
  for (let i = steps; i >= 0; i--) {
    ctx.time = t - i / 60;
    ctx.beat = ctx.time / ctx.params.wavePeriod;
    render(i ? 1 / 60 : 0);
  }
  render(0);
  gl.finish();
  const err = gl.getError();
  if (err) report('gl', `error 0x${err.toString(16)}`);
  return { errors: api.errors, eye: ctx.camera.eye, size: [canvas.width, canvas.height] };
};

/** Moves the clock by `dt` and draws: what a recording uses in place of the live loop. */
ctx.step = (dt) => {
  ctx.time += dt;
  ctx.beat += dt / ctx.params.wavePeriod;
  render(dt);
};
/** Small pictures of the present view under other slider values: draws each set of `list` and hands `take(i, canvas)` the result. */
ctx.preview = (list, size, take) => {
  const { params } = ctx, kept = { ...params };
  ctx.fixed = size;
  list.forEach((values, i) => {
    Object.assign(params, values); // unannounced: nothing but the shaders shall notice
    render(0);
    take(i, canvas);
  });
  Object.assign(params, kept);
  ctx.fixed = null;
  render(0);
};

await boot();
restore();
if (!rescue.world) ctx.studio?.open(query); // after a reload the island is already as the user left it
api.ready = true;
document.body.dataset.state = 'ready';
if (api.frozen) {
  veil.remove();
  api.shot({});
}
requestAnimationFrame(loop);
