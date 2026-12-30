import { Mesh, setState } from '../core/gl.js';
import { basins } from '../world/highlands.js';

const VS = /* glsl */ `
#include <frame>
layout(location = 0) in vec3 aPos;
out vec3 vPos;
void main() {
  vPos = aPos;
  gl_Position = uViewProj * vec4(aPos,1.);
}`;

const FS = /* glsl */ `
#include <world>
#include <noise>
in vec3 vPos;
out vec4 o;
void main() {
  vec2 p = vPos.xz;
  float d = vPos.y-heightAt(p);
  if (d <= 0. || vPos.y <= uWave.x) discard;
  vec2 wind = uWind.xy;
  float lee = smoothstep(.1,3.,heightAt(p-wind*6.)-vPos.y);
  float t = uTime * uWind.z;
  vec2 across = vec2(-wind.y,wind.x);
  float gust = textureLod(uNoiseTex, (p-wind*t)/22., 0.).r;
  float eddy = textureLod(uNoiseTex, p/6. + t*.03, 0.).g;
  float ripple = sin(dot(p,wind)*4.-t*2.6+gust*8.+eddy*5.) + sin(dot(p,across)*1.6+t*1.8+gust*9.);
  float light = (1.-lee)*min(1.,uWind.z);
  vec3 water = mix(vec3(.47,.84,.73),vec3(.09,.43,.54),smoothstep(0.,4.,d+.68*(gust-.5)));
  water += .05*(eddy-.5) + .09*(gust-.5);
  water += light*(.021*ripple+.44*smoothstep(1.6,1.95,ripple)*smoothstep(.3,.66,gust));
  water = mix(vec3(.88,.96,.85),water,smoothstep(.02,.24,d+.035*ripple*light));
  o = vec4(water,1.);
}`;

export function lakeMesh({ n, h, level, wet }, fill) {
  const vertices = [], half = n / 2;
  // A horizontal spill plane per wet cell, extended half a cell into the bank.
  // Depth testing clips it against the full resolution terrain.
  for (let i = 0; i < h.length; i++) {
    const y = level[i] - (1 - fill) * 6;
    if (!wet[i] || y <= h[i] + .02 || y < -1.2) continue;
    const x = i % n - half, z = Math.floor(i / n) - half;
    const a = x-.5, b = x+1.5, c = z-.5, d = z+1.5;
    vertices.push(a,y,c, a,y,d, b,y,c, b,y,c, a,y,d, b,y,d);
  }
  return new Float32Array(vertices);
}

export default async function create(ctx) {
  const { gl, params, world, terrain } = ctx;
  const mesh = new Mesh(gl, { attrs: [{ loc: 0, size: 3, data: 0, dynamic: true }] });
  const program = ctx.program('lakes', VS, FS);
  let dirty = true, changed = true, map, fill;
  terrain.onChange(() => { changed = true; });
  world.onChange(() => { if (changed) dirty = true; });
  return {
    name: 'lakes',
    drawOverlay() {
      if (!params.lakes) return;
      if (dirty || fill !== params.lakes) {
        if (dirty) map = basins(terrain);
        dirty = changed = false;
        fill = params.lakes;
        const vertices = lakeMesh(map, fill);
        mesh.update(0, vertices);
        mesh.count = vertices.length / 3;
      }
      if (!mesh.count) return;
      setState(gl);
      program.use();
      mesh.draw();
    },
  };
}
