// Film: camera moves as plain functions of the view they start from, played live or drawn frame by frame into a video.
// The whole island runs on one clock, so a recording never drops a frame, however long a picture takes.
import { clamp, lerp } from '../core/math.js';
import { mp4 } from './mp4.js';

/** Weighted motion: a slow start, a long middle, a soft landing. */
const ease = (u) => { const t = clamp(u); return t * t * t * (t * (6 * t - 15) + 10); };
const pitched = (p) => clamp(p, 3, 86);

export const FORMATS = {
  free: { label: 'Window', about: 'The picture as it stands on your screen' },
  reel: { label: '9:16', size: [1080, 1920], about: 'Reels, Stories, Shorts' },
  portrait: { label: '4:5', size: [1080, 1350], about: 'A post in the feed' },
  square: { label: '1:1', size: [1080, 1080], about: 'A square post' },
  wide: { label: '16:9', size: [1920, 1080], about: 'A landscape video' },
};

// `at(from, u)`: the pose at u (0 first frame, 1 last) of a move that starts from the pose `from`. `hours`: the light it runs through.
export const MOVES = {
  drift: { label: 'Drift', about: 'Barely moves: a slow slide and a breath closer', seconds: 6, at: (c, u) => ({ ...c, yaw: c.yaw + lerp(-5, 5, ease(u)), dist: c.dist / lerp(0.94, 1.06, ease(u)) }) },
  push: { label: 'Push in', about: 'Moves in on the place and settles', seconds: 7, at: (c, u) => ({ ...c, dist: c.dist / lerp(0.6, 1.2, ease(u)), pitch: pitched(c.pitch + lerp(7, -2, ease(u))), yaw: c.yaw + lerp(-7, 0, ease(u)) }) },
  reveal: { label: 'Reveal', about: 'Starts close and pulls back until all of it shows', seconds: 8, at: (c, u) => ({ ...c, dist: c.dist / lerp(2.2, 0.8, ease(u)), pitch: pitched(c.pitch + lerp(-6, 6, ease(u))), yaw: c.yaw + lerp(16, 0, ease(u)) }) },
  crane: { label: 'Crane', about: 'Rises from the ground to look down on the place', seconds: 8, at: (c, u) => ({ ...c, pitch: lerp(6, Math.max(c.pitch, 34), ease(u)), dist: c.dist / lerp(1.35, 0.85, ease(u)), yaw: c.yaw + lerp(-18, 0, ease(u)) }) },
  arc: { label: 'Arc', about: 'A slow quarter turn past the place', seconds: 9, at: (c, u) => ({ ...c, yaw: c.yaw + lerp(-38, 38, ease(u)) }) },
  orbit: { label: 'Orbit', about: 'Once all the way round; the last frame meets the first', seconds: 14, loops: true, at: (c, u) => ({ ...c, yaw: c.yaw + 360 * u }) },
  flyover: {
    label: 'Fly over', about: 'Low across the sea, toward the place and past it', seconds: 10,
    at: (c, u) => {
      const a = (c.yaw * Math.PI) / 180, k = lerp(-1, 0.3, ease(u)) * clamp(c.dist * 1.2, 24, 90);
      return { ...c, pitch: lerp(9, 17, ease(u)), dist: c.dist / 1.2, target: [c.target[0] - Math.sin(a) * k, c.target[1], c.target[2] - Math.cos(a) * k] };
    },
  },
  golden: { label: 'Last light', about: 'The last hour of sun, as the shadows grow long', seconds: 9, hours: [16, 18.7], at: (c, u) => ({ ...c, yaw: c.yaw + lerp(-9, 9, ease(u)), dist: c.dist / lerp(0.94, 1.06, ease(u)) }) },
  dusk: { label: 'Nightfall', about: 'From sunset into the night, until the stars are out', seconds: 10, hours: [18.2, 21], at: (c, u) => ({ ...c, yaw: c.yaw + lerp(-8, 8, ease(u)), dist: c.dist / lerp(0.92, 1.1, ease(u)) }) },
  day: { label: 'A whole day', about: 'Sunrise to dusk over a slow turn', seconds: 14, hours: [5.6, 19.6], at: (c, u) => ({ ...c, yaw: c.yaw + lerp(-18, 18, u) }) },
};

/** The part of a w x h window that a format shows: [x, y, w, h]. */
export function frameOf(format, w, h) {
  const { size } = FORMATS[format];
  if (!size) return [0, 0, w, h];
  const aspect = size[0] / size[1], fw = Math.min(w, h * aspect), fh = fw / aspect;
  return [(w - fw) / 2, (h - fh) / 2, fw, fh];
}

export function createFilm(ctx) {
  const { camera, params, canvas } = ctx;
  let stopped = false;
  const film = { busy: false };

  /** Puts the camera, and with it the light, where the move has them at u. `crop`: share of the window's height that is shown. */
  function pose(move, from, u, hours, crop = 1) {
    const at = move.at(from, u);
    if (crop !== 1) at.fov = (360 / Math.PI) * Math.atan(Math.tan((at.fov * Math.PI) / 360) * crop);
    camera.set(at, true);
    if (hours) params.set('hour', +(((lerp(hours[0], hours[1], u) % 24) + 24) % 24).toFixed(3));
  }
  const memory = () => ({ from: structuredClone(camera.goal), light: ['hour', 'sunAzimuth', 'sunElevation'].map((key) => [key, params[key]]) });
  function back({ from, light }) {
    camera.set(from, true);
    light.forEach(([key, v]) => params.set(key, v));
  }
  const clock = (move, u, n) => (move.loops ? u : n > 1 ? u * (n / (n - 1)) : 0);

  film.stop = () => (stopped = true);

  /** Plays a move in the window. Resolves when it is over or stopped. */
  film.play = (name, { seconds = MOVES[name].seconds, onProgress } = {}) => new Promise((done) => {
    const move = MOVES[name], kept = memory();
    let t = 0;
    stopped = false;
    film.busy = ctx.directed = true;
    ctx.direct = (dt) => {
      const u = Math.min(t / seconds, 1);
      pose(move, kept.from, u, move.hours);
      onProgress?.(u);
      t += dt;
      if (u < 1 && !stopped) return;
      ctx.direct = null;
      film.busy = ctx.directed = false;
      back(kept);
      done(!stopped);
    };
  });

  /** Draws a move frame by frame and returns it as an MP4 file; null when stopped. */
  film.record = async (name, { format = 'reel', seconds = MOVES[name].seconds, fps = 30, onProgress } = {}) => {
    if (!('VideoEncoder' in window)) throw new Error('This browser cannot write video. Chrome, Edge and Safari can.');
    const move = MOVES[name], kept = memory(), even = (v) => Math.round(v / 2) * 2;
    const [width, height] = FORMATS[format].size || [even(canvas.width), even(canvas.height)], crop = frameOf(format, canvas.clientWidth, canvas.clientHeight)[3] / canvas.clientHeight;
    const samples = [], n = Math.round(seconds * fps);
    let avcC = null, failed = null;
    const encoder = new VideoEncoder({
      output: (chunk, meta) => {
        if (meta?.decoderConfig?.description) avcC = new Uint8Array(ArrayBuffer.isView(meta.decoderConfig.description) ? meta.decoderConfig.description.buffer : meta.decoderConfig.description).slice();
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        samples.push({ data, key: chunk.type === 'key' });
      },
      error: (e) => (failed = e),
    });
    // Painted grain and foam are hard on an encoder: give it room.
    const config = { codec: 'avc1.640033', width, height, framerate: fps, bitrate: Math.round(width * height * fps * 0.42), avc: { format: 'avc' }, latencyMode: 'quality' };
    if (!(await VideoEncoder.isConfigSupported(config)).supported) throw new Error('This browser cannot write H.264 video.');
    encoder.configure(config);
    stopped = false;
    film.busy = ctx.directed = ctx.held = true; // the live loop waits
    ctx.fixed = [width, height];
    try {
      for (let i = 0; i < n && !stopped && !failed; i++) {
        pose(move, kept.from, clock(move, i / n, n), move.hours, crop);
        ctx.step(1 / fps);
        const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
        encoder.encode(frame, { keyFrame: i % fps === 0 });
        frame.close();
        onProgress?.((i + 1) / n);
        do await new Promise((r) => setTimeout(r)); while (encoder.encodeQueueSize > 3);
      }
      if (!stopped && !failed) await encoder.flush();
    } finally {
      if (encoder.state !== 'closed') encoder.close();
      ctx.fixed = null;
      film.busy = ctx.directed = ctx.held = false;
      back(kept);
    }
    if (failed) throw failed;
    return stopped ? null : mp4({ samples, width, height, fps, avcC });
  };
  return film;
}
