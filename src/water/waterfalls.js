import { Mesh, setState } from '../core/gl.js';
import { cascade, spray, wash } from './cascade.js';

const VS = /* glsl */ `
#include <swash>
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec4 aMark;
layout(location = 2) in vec2 aUpstream;
out vec4 vMark;
out float vCover;
${spray}
void main() {
  vec3 p = aPos;
  bool seaFoam = false;
  // The generated stone buttresses stand proud of the height field.
  if (aMark.w < .5) {
    for (int i = 0; i <= 14; ++i) {
      float d = float(i) * .25;
      float rock = objectTop(p.xz + aUpstream * d);
      p.y = max(p.y, rock + .28 - .8 * d * d);
    }
  } else {
    if (p.y < uWave.x + .5) {
      float bed = heightAt(p.xz);
      if (bed < uWave.x + .35) {
        Swash s = swashAt(p.xz, bed);
        seaFoam = aMark.w < 1.5 && bed < uWave.x + .14;
        float crest = crestLift(s, s.shore.b) * smoothstep(0., .25, s.depth);
        p.y = max(p.y, s.level + crest + .045);
      }
    }
    if (aMark.w > 1.5) {
      p.y = max(p.y, objectTop(p.xz) + .12);
      p += toss(aMark, uTime, -aUpstream, transpose(uView)[0].xyz, transpose(uView)[1].xyz);
    }
  }
  // As with the sea spray, allow a little depth for the rock details
  // missing from the coarse top map. Never pull through the near plane.
  float bias = aMark.w < .5 ? .23 + .82 * aMark.z : .055;
  bias = min(bias, .055 * distance(p, uCamPos.xyz));
  vec4 clip = uViewProj * vec4(p, 1.);
  if (seaFoam && clip.w > uLens.x * 2.) {
    // Match the water grid's distance-dependent depth offset. Otherwise
    // the sea hides even foam that is physically above its surface.
    float away = distance(p, uCamPos.xyz);
    vec4 nearer = uViewProj * vec4(mix(p, uCamPos.xyz, min(.4, .16 / away + .01)), 1.);
    clip.z = nearer.z * clip.w / nearer.w;
  } else if (clip.w > uLens.x + bias) {
    vec4 nearer = uViewProj * vec4(p - uCamFwd.xyz * bias, 1.);
    clip.z = nearer.z * clip.w / nearer.w;
  }
  gl_Position = clip;
  // Let the sea paint take over from the current in the shallows.
  float shore = smoothstep(.08, .52, (aMark.w < .5 ? p.y : aPos.y) - uWave.x);
  vCover = aMark.w > 1.5 ? 1. : mix(aMark.w > .5 ? .87 : .06, 1., shore);
  vMark = aMark;
  // A rock can lift just one side of the sheet several metres. Carry the
  // paint up with it, rather than stretching one highlight over a whole face.
  if (aMark.w < .5) vMark.y -= (p.y - aPos.y) * .105;
}`;

const FS = /* glsl */ `
#include <frame>
in vec4 vMark;
in float vCover;
out vec4 o;
${wash}
void main() {
  vec4 c = cascadePaint(vMark, uTime);
  c.a *= vCover;
  o = vec4(c.rgb * c.a, c.a);
}`;

export default async function create(ctx) {
  const { terrain, world, gl, params } = ctx;
  const program = ctx.program('waterfalls', VS, FS);
  const meshes = [];
  let seen;
  terrain.onChange((rect) => { if (rect.height) seen = null; });
  params.on((key) => { if (key === 'tide') seen = null; });
  const ground = (x, z) => terrain.heightAt(x, z);

  return {
    name: 'waterfalls',
    drawOverlay() {
      const paths = world.waterfalls;
      if (!paths.length) return;
      if (paths !== seen) {
        paths.forEach((path, i) => {
          if (path === seen?.[i]) return;
          const mesh = meshes[i] ||= new Mesh(gl, { mode: gl.TRIANGLE_STRIP, attrs: [
            { loc: 0, size: 3, data: 0, dynamic: true },
            { loc: 1, size: 4, data: 0, dynamic: true },
            { loc: 2, size: 2, data: 0, dynamic: true },
          ] });
          const vertices = cascade(path, ground, params.tide);
          const pos = new Float32Array(vertices.length * 3), marks = new Float32Array(vertices.length * 4);
          const upstream = new Float32Array(vertices.length * 2);
          vertices.forEach(([x, y, z, u, v, grade, kind, dx = 0, dz = 0], j) => {
            upstream.set([dx, dz], j * 2);
            pos.set([x, y, z], j * 3);
            marks.set([u, v, grade, kind], j * 4);
          });
          mesh.update(0, pos);
          mesh.update(1, marks);
          mesh.update(2, upstream);
          mesh.count = vertices.length;
        });
        seen = paths;
      }
      setState(gl, { write: false, blend: 'premul' });
      program.use();
      paths.forEach((_, i) => meshes[i].draw());
    },
  };
}
