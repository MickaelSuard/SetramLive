import { STUFF_CODE } from './materials'
import { SUN } from './math'

const vec = (values: readonly number[]) => `vec3(${values.map((v) => v.toFixed(4)).join(',')})`
const COMMON = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
const vec3 SUN = ${vec(SUN)};
uniform vec3 u_eye;
/** Night, cloud and rain, from 0 to 1. */
uniform vec3 u_air;
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.), f.x), f.y); }
float cloud(vec2 p) { return .5 * noise(p) + .27 * noise(p * 2.1 + 7.) + .15 * noise(p * 4.3 + 3.) + .08 * noise(p * 8.7); }
vec3 haze(vec3 d) {
  vec3 day = mix(vec3(.68, .80, .91), vec3(.90, .89, .85), .5 * pow(max(dot(normalize(vec3(d.xy, .001)), normalize(vec3(SUN.xy, 0.))), 0.), 3.));
  // At night the town lights the bottom of the sky.
  return mix(mix(day, vec3(.68, .705, .73), u_air.y), mix(vec3(.058, .064, .092), vec3(.088, .080, .080), u_air.y), u_air.x);
}
vec3 sky(vec3 d) { float h = max(d.z, 0.); return mix(haze(d), mix(mix(vec3(.17, .38, .74), vec3(.53, .565, .61), u_air.y), mix(vec3(.010, .016, .040), vec3(.040, .038, .044), u_air.y), u_air.x), 1. - exp(-3.2 * h)); }
/** Share of a stripe from a to b covered by a pixel of width w around x. */
float band(float x, float a, float b, float w) { return clamp((min(b, x + w * .5) - max(a, x - w * .5)) / w, 0., 1.); }
float box(vec2 p, vec2 a, vec2 b, vec2 w) { return band(p.x, a.x, b.x, w.x) * band(p.y, a.y, b.y, w.y); }
float lines(float x, float size, float width, float w) { return w > size * .5 ? width / size : band(mod(x, size), 0., width, w); }
/** 1 up close, 0 once a detail of this size no longer covers a pixel or two. */
float fine(float size, float w) { return 1. - smoothstep(.25, .8, w / size); }
`
const LIGHT = `
uniform sampler2DShadow u_shadow;
uniform mat4 u_sun;
float sunlit(vec3 p, vec3 n) {
  vec3 q = (u_sun * vec4(p + n * .22, 1.)).xyz;
  vec2 e = abs(q.xy - .5);
  float edge = smoothstep(.42, .5, max(e.x, e.y));
  if (edge >= 1.) return 1.;
  float s = 0.;
  for (int i = 0; i < 4; i++) s += texture(u_shadow, vec3(q.xy + (vec2(i & 1, i >> 1) - .5) * .0009, q.z - .0012));
  return mix(s * .25, 1., edge);
}
vec3 shaded(vec3 c, vec3 n, float sun) {
  vec3 around = mix(vec3(.34, .33, .32), vec3(.45, .51, .61), n.z * .5 + .5), straight = vec3(.97, .89, .73) * (1. - .97 * u_air.y);
  // No sun, no shadows: neither under the clouds nor at night.
  around *= 1. + .24 * u_air.y;
  return c * (around * mix(vec3(1.), vec3(.135, .148, .185), u_air.x) + straight * (1. - u_air.x) * max(dot(n, SUN), 0.) * sun);
}
/** Where the headlights point, and the nearest street lamps: metres from the eye, then how bright. */
uniform vec3 u_beam;
uniform vec4 u_lamps[8];
/** How many times brighter than the night a place is lit. */
vec3 lit(vec3 ray, float far) {
  float ahead = dot(ray, u_beam);
  vec3 sum = vec3(1., .90, .68) * (smoothstep(.86, .985, ahead) * 9. + smoothstep(.55, .95, ahead) * 2.) / (1. + far * far / 620.), p = ray * far;
  for (int k = 0; k < 8; k++) { vec3 q = p - u_lamps[k].xyz; sum += vec3(1., .72, .38) * u_lamps[k].w * 8.5 / (1. + dot(q, q) / 34.); }
  return sum;
}
vec3 veiled(vec3 c, vec3 ray, float far) {
  // Lamps add the same light whatever is left of the day: weighed against it, dusk is not blown out.
  if (u_air.x > .01) c *= 1. + u_air.x * lit(ray, far) * .15 / mix(1., .15, u_air.x);
  return mix(c, haze(ray), smoothstep(mix(60., 30., u_air.z), mix(520., 400., u_air.z), far) * .93);
}
`

/** Metres by which paint on the ground is brought closer to the eye, for the depth test only: it lies on the land without sinking into it. */
const PULLED = `
vec4 pulled(mat4 m, vec3 p, vec3 eye, float near) {
  vec4 q = m * vec4(p, 1.);
  float far = max(distance(eye, p), .001), f = min(near + far * .012, far * .5) / far;
  return vec4(q.xy, (m * vec4(mix(p, eye, f), 1.)).z / (1. - f), q.w);
}
`
const TURF = STUFF_CODE + `
/** Mown grass; two scales hide the repetition. */
vec3 lawn(vec2 p) { return mix(vec3(.33, .43, .17), vec3(.45, .53, .24), noise(p * .21)) * turf(p) * (.55 + .45 * turf(p.yx * .23)); }
`
/** The ground seen from the air, over a whole cell. */
const PHOTO = `
uniform sampler2D u_photo;
/** Size of the cell in metres, then 1 when there is a picture. */
uniform vec3 u_cover;
vec3 photo(vec2 p, float soft) { return textureLod(u_photo, vec2(p.x / u_cover.x, 1. - p.y / u_cover.y), soft).rgb; }
`

export const SKY = {
  vertex: `#version 300 es
uniform vec3 u_right, u_up, u_ahead;
out vec3 v_ray;
void main() { vec2 p = vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.); v_ray = u_ahead + u_right * p.x + u_up * p.y; gl_Position = vec4(p, 1., 1.); }`,
  fragment: `${COMMON}
in vec3 v_ray;
out vec4 colour;
void main() {
  vec3 d = normalize(v_ray), c = sky(d);
  if (d.z > .01) { float m = cloud(d.xy / (d.z + .12) * 1.6 + 4.); c = mix(c, vec3(.97, .97, .96), smoothstep(.56, .82, m) * smoothstep(.01, .22, d.z) * .75 * (1. - u_air.y) * (1. - u_air.x)); }
  float s = max(dot(d, SUN), 0.), clear = (1. - u_air.y) * (1. - u_air.x);
  c += vec3(1., .92, .75) * (.16 * pow(s, 12.) + .5 * pow(s, 900.)) * clear;
  if (u_air.x > .5 && d.z > .06) {
    vec2 q = vec2(atan(d.y, d.x) * 190., d.z * 150.);
    c += vec3(.75, .8, .9) * smoothstep(.9975, 1., hash(floor(q))) * smoothstep(.34, .08, length(fract(q) - .5)) * (u_air.x - .5) * 2. * (1. - u_air.y) * smoothstep(.06, .3, d.z);
  }
  colour = vec4(c, 1.);
}`,
}

export const LAND_SHADER = {
  vertex: `#version 300 es
uniform mat4 u_matrix;
in vec3 a_pos;
in vec4 a_normal;
out vec3 v_pos, v_normal;
out float v_town;
void main() { v_pos = a_pos; v_normal = a_normal.xyz; v_town = a_normal.w; gl_Position = u_matrix * vec4(a_pos, 1.); }`,
  fragment: `${COMMON}${LIGHT}${TURF}${PHOTO}
in vec3 v_pos, v_normal;
in float v_town;
out vec4 colour;
void main() {
  vec2 p = v_pos.xy, across = fwidth(p);
  vec3 n = normalize(v_normal), ray = normalize(v_pos - u_eye), grass = lawn(p), c;
  float wide = max(max(across.x, across.y), .002), far = log2(wide);
  if (u_cover.z > .5) {
    // The picture tells the colours and where the grass is; up close it is a blur, so the material is drawn over it with a clean edge.
    vec3 seen = photo(p, clamp(far, .6, 6.)), broad = photo(p, clamp(far, 4., 6.));
    float light = dot(broad, vec3(.3, .59, .11)), green = (seen.g - max(seen.r, seen.b)) / max(dot(seen, vec3(.3, .59, .11)), .2) + (turf(p).g - 1.) * .035;
    broad.g = min(broad.g, max(broad.r, broad.b) * .985);
    vec3 hard = mix(vec3(light), broad, .65) * mix(asphalt(p), concrete(p * .7), .4);
    c = mix(hard, grass * clamp(light / .42, .75, 1.3), smoothstep(.058, .078 + wide * .02, green));
  } else c = mix(grass, vec3(.53, .52, .50) * asphalt(p), smoothstep(.24, .30, v_town));
  // Steep banks are never paved.
  c = mix(c, grass * .85, smoothstep(.95, .84, n.z) * .85);
  colour = vec4(veiled(shaded(c, n, sunlit(v_pos, n)), ray, distance(v_pos, u_eye)), 1.);
}`,
}

export const GROUND_SHADER = {
  vertex: `#version 300 es
uniform mat4 u_matrix;
uniform vec3 u_eye;
${PULLED}
in vec3 a_pos;
in vec2 a_uv;
in vec4 a_kind;
out vec2 v_uv;
out vec3 v_pos;
flat out vec4 v_kind;
void main() { v_pos = a_pos; v_uv = a_uv; v_kind = a_kind; gl_Position = pulled(u_matrix, a_pos, u_eye, .4); }`,
  fragment: `${COMMON}${LIGHT}${TURF}${PHOTO}
in vec2 v_uv;
in vec3 v_pos;
flat in vec4 v_kind;
out vec4 colour;
const vec3 PAINT = vec3(.88, .88, .86);
/** What a street or a square is made of: asphalt, setts, slabs or concrete. */
vec3 paved(float cover, vec2 m) {
  if (cover < .5) return vec3(.42, .415, .405) * asphalt(m);
  if (cover < 1.5) return vec3(.47, .455, .435) * setts(m);
  if (cover < 2.5) return vec3(.60, .575, .535) * pavers(m);
  return vec3(.60, .595, .575) * concrete(m);
}
void main() {
  float kind = v_kind.x, half_ = v_kind.y / 10., seed = v_kind.w, along = v_uv.x, across = v_uv.y, side = abs(across), alpha = 1.;
  vec2 p = v_pos.xy, w = max(fwidth(v_uv), vec2(.002)), m = v_uv + seed * .37;
  vec3 c, n = vec3(0., 0., 1.);
  float gloss = 0.;
  int flags = int(v_kind.z + .5);
  // How light the real surface is around here, whatever stood on it.
  float tone = u_cover.z > .5 ? dot(photo(p, 5.), vec3(.3, .59, .11)) : .47;
  if (kind < 2.5) {
    vec3 ray = normalize(v_pos - u_eye);
    n = normalize(vec3((noise(p * .9) - .5) * .12, (noise(p * .9 + 9.) - .5) * .12, 1.));
    c = mix(vec3(.20, .27, .25), sky(reflect(ray, n)), .25 + .6 * pow(1. - abs(ray.z), 4.));
  } else if (kind < 3.5) {
    c = (flags > 0 ? vec3(.575, .56, .53) * slabs(m) : vec3(.485, .47, .455) * asphalt(m * 1.3)) * clamp(tone / .50, .88, 1.12);
  } else if (kind < 4.5) c = v_kind.z > .5 ? vec3(.50, .49, .47) * asphalt(m) : vec3(.56, .50, .40) * asphalt(m * .8);
  else if (kind < 5.5) {
    // Granite kerbstones; the face, on the road side, is what shows their height.
    c = vec3(.69, .68, .655) * concrete(m) * (.94 + .12 * hash(vec2(floor(along), seed))) * (1. - .45 * lines(along, 1., .015, w.x) * fine(.03, w.x));
    c *= 1. - .5 * band(side, 0., half_ + .04, w.y);
  } else if (kind < 6.5) {
    float cover = float(flags & 3), kerb = (across > 0. ? (flags & 4) : (flags & 8)) > 0 ? 1. : 0.;
    c = paved(cover, m) * clamp(tone / .47, .82, 1.25);
    if (cover < .5) {
      // Trenches and repairs, cut straight and a shade apart from the rest.
      float cell = floor(along / 17.), h = hash(vec2(cell, seed)), start = 3. + 8. * hash(vec2(cell, seed + 3.)), size = 1.5 + 5. * fract(h * 7.), mid = (hash(vec2(cell, seed + 5.)) - .5) * half_ * 1.3;
      vec2 q = vec2(mod(along, 17.) - start, across - mid), r = vec2(size, .45 + .7 * fract(h * 13.));
      float patch_ = step(h, .42) * box(q, -r * .5, r * .5, w), rim = step(h, .42) * box(q, -r * .5 - .03, r * .5 + .03, w) - patch_;
      c *= 1. - patch_ * (.10 + .14 * fract(h * 29.)) - .3 * rim * fine(.05, max(w.x, w.y));
      // Tyres polish two strips in each lane.
      c *= 1. + .05 * (smoothstep(.45, .1, abs(side - half_ * .5 - .8)) + smoothstep(.45, .1, abs(side - half_ * .5 + .8)));
      // Manhole covers.
      vec2 hole = vec2(mod(along + seed * 3.1, 34.) - 17., across - (hash(vec2(floor((along + seed * 3.1) / 34.), seed + 9.)) - .5) * half_);
      float r2 = length(hole), edge = max(w.x, w.y);
      if (r2 < .5) c = mix(c, vec3(.27, .26, .25) * (.8 + .4 * step(.5, fract((hole.x + hole.y) * 11.)) * fine(.09, edge)) * (1. - .5 * smoothstep(.05, .0, abs(r2 - .34))), smoothstep(.40 + edge * .5, .40 - edge * .5, r2));
    }
    // A gutter of paler concrete runs along the kerb; elsewhere the edge crumbles into the grass.
    if (kerb > .5) c = mix(c, vec3(.56, .55, .53) * concrete(m) * (1. - .35 * lines(along, 2., .02, w.x) * fine(.04, w.x)), band(side, half_ - .27, half_, w.y));
    else alpha = 1. - smoothstep(half_ - .16, half_ - .04, side + (asphalt(m).g - 1.) * .5);
  } else if (kind < 7.5) {
    bool oneway = (flags & 1) > 0, large = (flags & 2) > 0, rural = (flags & 4) > 0;
    float dash = lines(along, large || rural ? 13. : 5., 3., w.x), cycle = half_ - 1.5;
    alpha = (flags & 8) > 0 ? band(side, -1., .06, w.y) * (side < .3 ? dash : 0.) : 0.;
    if (rural && large) alpha = max(alpha, band(side, half_ - .28, half_ - .15, w.y) * lines(along, 6.5, 3., w.x));
    if ((across > 0. ? (flags & 16) : (flags & 32)) > 0) alpha = max(alpha, band(side, cycle, cycle + .12, w.y) * lines(along, 4.33, 3., w.x));
    c = PAINT;
    // Worn down to the stones.
    alpha *= smoothstep(.62, .95, asphalt(m).g + .12) * .92;
  } else if (kind < 12.5) {
    if (kind < 8.5) c = vec3(.60, .595, .575) * concrete(m) * (1. - .35 * lines(along, 5., .03, w.x) * fine(.05, w.x));
    else if (kind < 9.5) { c = lawn(p) * 1.04; alpha = 1. - smoothstep(half_ - .1, half_, side); }
    else if (kind < 10.5) c = vec3(.58, .555, .515) * pavers(m);
    else if (kind < 11.5) c = vec3(.47, .44, .41) * asphalt(m * .35) * asphalt(m * 1.9);
    else c = paved(0., m) * clamp(tone / .47, .82, 1.25);
  } else if (kind < 13.5) {
    float head = band(across, -.036, .036, w.y), groove = band(side, .036, .085, w.y);
    c = mix(vec3(.12, .12, .13), vec3(.70, .71, .73), head / max(head + groove, .001));
    alpha = min(1., head + groove * .8);
    gloss = head * .5;
  } else if (kind < 14.5) {
    c = PAINT;
    alpha = lines(across + half_ + .25, 1., .5, w.y) * band(side, 0., half_ - .2, w.y) * band(abs(along), 0., 1.4, w.x) * smoothstep(.62, .95, asphalt(p).g + .12) * .93;
  } else if (kind < 15.5) {
    // Pedestrian street: the same ground from wall to wall, a channel in the middle for the rain.
    float cover = v_kind.z;
    c = (cover < .5 ? vec3(.50, .485, .465) * asphalt(m * 1.2) : paved(cover, m)) * clamp(tone / .47, .9, 1.15);
    c = mix(c, vec3(.52, .505, .48) * setts(m * 1.4), band(side, 0., .22, w.y));
    c *= 1. - .3 * band(abs(side - .22), 0., .015, w.y) * fine(.03, w.y);
    c = mix(c, vec3(.60, .58, .545) * slabs(m), band(side, half_ - 1.7, half_, w.y) * step(2.6, half_));
  } else c = paved(v_kind.z, p) * clamp(tone / .50, .88, 1.15);
  if (alpha < .01) discard;
  vec3 ray = normalize(v_pos - u_eye);
  float sun = sunlit(v_pos, vec3(0., 0., 1.));
  // Rain darkens the ground and makes it shine, in patches.
  float wet = kind > 2.5 && !(kind > 8.5 && kind < 9.5) ? u_air.z * (.65 + .35 * noise(p * .4)) : 0.;
  c *= 1. - .30 * wet;
  gloss = max(gloss, wet * (.12 + 1.1 * pow(1. - abs(ray.z), 4.)));
  if (kind > 2.5) c = shaded(c, n, sun);
  c += gloss * .5 * sky(reflect(ray, n)) * (.4 + .6 * sun);
  colour = vec4(veiled(c, ray, distance(v_pos, u_eye)), alpha);
}`,
}

/** Hedges, walls and fences. */
export const FENCE_SHADER = {
  vertex: `#version 300 es
uniform mat4 u_matrix;
in vec3 a_pos;
in vec2 a_uv;
in vec4 a_kind;
out vec3 v_pos;
out vec2 v_uv;
flat out vec4 v_kind;
void main() { v_pos = a_pos; v_uv = a_uv; v_kind = a_kind; gl_Position = u_matrix * vec4(a_pos, 1.); }`,
  fragment: `${COMMON}${LIGHT}${STUFF_CODE}
in vec3 v_pos;
in vec2 v_uv;
flat in vec4 v_kind;
out vec4 colour;
void main() {
  bool top = v_kind.x > 3.5;
  float kind = top ? v_kind.x - 4. : v_kind.x, tall = v_kind.w / 40.;
  vec2 w = max(fwidth(v_uv), vec2(.002));
  vec3 n = top ? vec3(0., 0., 1.) : vec3((v_kind.yz - 128.) / 100., 0.), ray = normalize(v_pos - u_eye), c;
  if (kind < .5) {
    vec3 leaf = turf(v_uv * 1.6 + v_kind.y), big = turf(v_uv.yx * .5);
    c = vec3(.235, .335, .135) * leaf * leaf * (.5 + .5 * big);
    n = normalize(n + (leaf - 1.) * .9);
  } else if (kind < 1.5) {
    c = vec3(.68, .65, .59) * render(v_uv);
    if (!top) c = mix(c, vec3(.60, .58, .55) * concrete(v_uv), band(v_uv.y, tall - .12, tall + .1, w.y));
  } else {
    if (dot(n, ray) > 0.) n = -n;
    float bars = max(lines(v_uv.x, .11, .022, w.x), max(lines(v_uv.x, 2.4, .06, w.x), max(band(v_uv.y, .2, .24, w.y), band(v_uv.y, tall - .06, tall, w.y))));
    // Too thin to be drawn one by one from afar: some pixels stand for the bars.
    if (bars < .15 + .7 * hash(gl_FragCoord.xy)) discard;
    c = vec3(.22, .29, .25);
  }
  float sun = sunlit(v_pos, n);
  c = shaded(c, n, sun) * mix(.72, 1., smoothstep(0., .5, top ? 1. : v_uv.y));
  colour = vec4(veiled(c, ray, distance(v_pos, u_eye)), 1.);
}`,
}

export const BUILDING_SHADER = {
  vertex: `#version 300 es
uniform mat4 u_matrix;
in vec3 a_pos;
in vec2 a_uv;
in vec4 a_normal;
in vec4 a_colour;
in vec4 a_params;
out vec2 v_uv;
out vec3 v_colour;
out vec3 v_pos;
flat out vec4 v_normal;
flat out float v_kind;
flat out vec4 v_params;
void main() {
  gl_Position = u_matrix * vec4(a_pos, 1.);
  v_uv = a_uv; v_colour = a_colour.rgb; v_kind = floor(a_colour.a * 255. + .5); v_normal = vec4(a_normal.xyz, floor(a_normal.w * 127. + .5)); v_params = a_params; v_pos = a_pos;
}`,
  // Windows, doors and courses are computed, not photographed. Every edge is averaged over the pixel, or far façades would sparkle.
  fragment: `${COMMON}${LIGHT}${STUFF_CODE}
in vec2 v_uv;
in vec3 v_colour;
in vec3 v_pos;
flat in vec4 v_normal;
flat in float v_kind;
flat in vec4 v_params;
out vec4 colour;
void main() {
  vec3 c = v_colour, n = normalize(v_normal.xyz), ray = normalize(v_pos - u_eye);
  float seed = v_params.w, kind = mod(v_kind, 4.), era = floor(v_kind / 4.), material = v_normal.w, height = v_uv.y * v_params.y / 20., dim = 1.;
  vec3 mirror = vec3(0.);
  if (kind < .5) {
    vec2 w = max(fwidth(v_uv), vec2(.003));
    if (v_params.z > .5) {
      vec2 m = vec2(v_uv.x + seed, -v_uv.y);
      if (material > .5 && material < 1.5) c *= tiles(m);
      else if (material > 2.5 && material < 3.5) c *= 1. - .22 * lines(v_uv.x, .5, .04, w.x);
      else c *= slate(m);
      float cell = floor(v_uv.x / 4.6), skylight = step(hash(vec2(cell, seed)), .22) * box(vec2(mod(v_uv.x, 4.6), v_uv.y), vec2(1.9, 1.5), vec2(2.7, 2.6), w);
      c = mix(c, vec3(.2, .25, .3), skylight);
      mirror = sky(reflect(ray, n)) * skylight * .5;
    } else c *= concrete(v_uv * .6);
  } else if (kind < 2.5) {
    float bay = v_params.x / 20., storey = v_params.y / 20., floors = v_params.z, eave = storey * floors, level = floor(v_uv.y);
    vec2 metres = vec2(v_uv.x * max(bay, 2.75), height), w = max(fwidth(metres), vec2(.003)), p = vec2((fract(v_uv.x) - .5) * bay, height - level * storey);
    bool bricks = material > 3.5 && material < 4.5, stone = material > .5 && material < 2.5;
    vec2 m = vec2(metres.x + seed * 1.7, -height);
    if (bricks) c *= brick(m);
    else if (stone) c *= ashlar(m);
    else if (material > 5.5 && material < 6.5) c *= (1. + (hash(vec2(floor(metres.x / .14), seed)) - .5) * .25 * fine(.14, w.x)) * (1. - .3 * lines(metres.x, .14, .015, w.x) * fine(.04, w.x));
    else if (material > 2.5 && material < 3.5) c *= 1. - .16 * lines(height, max(storey, 2.5), .03, w.y) - .10 * lines(metres.x, max(bay, 2.75), .025, w.x);
    else c *= render(m);
    float plinth = band(height, -9., .5, w.y);
    c = mix(c, c * vec3(.70, .69, .68), plinth);
    if (!bricks || floors < 5.) c = mix(c, min(c * 1.13 + .03, 1.), .8 * band(height, eave - .3, eave, w.y) + (floors > 1.5 && era < 3. ? .65 * band(height, storey - .12, storey + .05, w.y) : 0.));
    dim *= 1. - .22 * band(height, eave - .55, eave - .3, w.y);
    if (bay > 0. && level > -.5 && level < floors) {
      vec2 column = vec2(floor(v_uv.x), seed), id = vec2(column.x, level) + seed;
      float h = hash(id), high = min(storey - .36, 2.32);
      bool shop = kind > 1.5 && level < .5, door = !shop && level < .5 && hash(id + 7.) < .28;
      bool balcony = !shop && !door && era > 2.5 && floors > 3.5 && level > .5 && hash(column + 31.) < .55;
      vec2 low = shop ? vec2(-bay * .5 + .14, .42) : vec2(door ? -.5 : balcony ? -.8 : era > 2.5 ? -.68 : -.52, door || balcony ? 0. : .92), up = shop ? vec2(bay * .5 - .14, min(storey - .72, 2.55)) : vec2(-low.x, high);
      float surround = box(p, low - vec2(.16, .13), up + vec2(.16, .2), w), hole = box(p, low, up, w);
      if (!shop && era < 3.) c = mix(c, bricks ? vec3(.84, .80, .72) : min(c * 1.10 + .05, 1.), surround);
      // The sill casts a line of shadow; the reveal darkens the top of the opening.
      dim *= 1. - .35 * box(p, vec2(low.x - .14, low.y - .30), vec2(up.x + .14, low.y - .13), w) * (door || shop || balcony ? 0. : 1.);
      vec3 r = reflect(ray, n);
      vec3 seen = mix(vec3(.40, .38, .35) * (1. - .93 * u_air.x), sky(r), smoothstep(.16, .30, r.z + .07 * (noise(r.xy * 9. + seed) - .5)));
      vec3 glass = mix(vec3(.10, .115, .13), vec3(.20, .19, .17), h * h);
      if (!shop && h > .45) glass = mix(glass, vec3(.74, .72, .67), .85 * band(abs(p.x), up.x * (.35 + .4 * h), up.x, w.x));
      if (shop) {
        // A dim room, and what is on display in front of it.
        float slot = floor(p.x / .62), s = hash(vec2(slot + column.x * 7., seed)), off = (fract(p.x / .62) - .5) * .62, tall = .75 + .85 * s;
        glass = mix(vec3(.23, .205, .17), vec3(.10, .10, .105), smoothstep(.5, 2.3, p.y));
        vec3 goods = mix(mix(vec3(.62, .58, .50), vec3(.46, .20, .17), step(.55, fract(s * 7.))), vec3(.20, .29, .36), step(.78, fract(s * 7.)));
        glass = mix(glass, goods * .62, step(.3, fract(s * 13.)) * band(abs(off), 0., .13 + .12 * fract(s * 23.), w.x) * band(p.y, .42, tall, w.y));
        glass = mix(glass, vec3(.95, .86, .66), .75 * band(abs(off), 0., .05, w.x) * band(p.y, up.y - .42, up.y - .34, w.y));
      }
      float bars = shop ? max(1. - box(p, low + .05, up - .05, w), band(abs(abs(p.x) - bay * .18), 0., .025, w.x)) : max(band(abs(p.x), 0., .035, w.x), max(1. - box(p, low + .065, up - .065, w), balcony ? 0. : band(p.y, 1.78, 1.82, w.y)));
      vec3 frame = shop ? vec3(.17, .17, .18) : hash(vec2(seed, 23.)) < .8 ? vec3(.87, .87, .84) : vec3(.33, .30, .28);
      if (door) {
        glass = mix(mix(vec3(.18, .26, .31), vec3(.40, .22, .16), hash(vec2(seed, 3.))), vec3(.80, .80, .77), step(.75, hash(vec2(seed, 4.))));
        glass *= 1. - .3 * lines(p.y + .1, .72, .04, w.y) * band(abs(p.x), 0., .4, w.x);
        bars = 0.;
      } else mirror = seen * hole * (1. - bars) * (.18 + .62 * pow(1. - abs(dot(ray, n)), 3.));
      // Someone is home behind some of the windows, and shops keep their lights on.
      if (!door && u_air.x > .01) mirror += u_air.x * hole * (1. - bars) * (shop ? .55 * step(hash(column + 53.), .6) : .62 * step(hash(id + 41.), .30)) * mix(vec3(1., .70, .36), vec3(.96, .86, .68), hash(id + 5.)) * (.35 + glass * 1.1);
      glass *= 1. - .5 * band(p.y, up.y - .20, up.y, w.y) - .25 * band(p.x, low.x, low.x + .1, w.x);
      c = mix(c, mix(glass, frame, clamp(bars, 0., 1.)), hole);
      if (!shop && !door && !balcony && era < 4. && hash(vec2(seed, 11.)) < .55) {
        float tint = hash(vec2(seed, 5.));
        vec3 shutter = tint < .4 ? vec3(.86, .86, .83) : tint < .65 ? vec3(.47, .55, .59) : tint < .85 ? vec3(.30, .41, .38) : vec3(.42, .27, .20);
        float leaf = band(abs(p.x), -low.x + .02, -low.x + .54, w.x) * band(p.y, low.y, up.y, w.y);
        c = mix(c, shutter * (1. - .28 * lines(p.y, .075, .025, w.y) * fine(.05, w.y)), leaf);
        dim *= 1. - .25 * band(abs(p.x), -low.x + .54, -low.x + .6, w.x) * band(p.y, low.y, up.y, w.y);
      } else if (!shop && !door && !balcony && era > 2.5) c = mix(c, vec3(.84, .84, .82), box(p, vec2(low.x, up.y - (h > .7 ? 1. : .22)), up, w) * .9);
      if (balcony) {
        float reach = up.x + .45, rail = band(abs(p.x), 0., reach, w.x);
        c = mix(c, mix(vec3(.24, .25, .27), c, .5), rail * band(p.y, .06, .98, w.y) * (.35 + .5 * lines(p.x, .12, .03, w.x)));
        c = mix(c, vec3(.22, .23, .25), rail * band(p.y, .96, 1.03, w.y));
        c = mix(c, vec3(.80, .79, .76), rail * band(p.y, -.02, .12, w.y));
      }
      if (shop) {
        float hue = hash(vec2(seed, 17.)), sign = band(height, up.y + .1, up.y + .6, w.y) * band(abs(p.x), 0., bay * .5 - .02, w.x);
        vec3 paint = hue < .3 ? vec3(.20, .24, .28) : hue < .5 ? vec3(.55, .16, .14) : hue < .7 ? vec3(.16, .34, .28) : hue < .85 ? vec3(.80, .77, .70) : vec3(.18, .27, .46);
        c = mix(c, paint, sign);
        float letters = band(height, up.y + .24, up.y + .46, w.y) * band(abs(p.x), 0., bay * .3, w.x) * step(.35, hash(vec2(floor(metres.x / .13), seed))) * fine(.13, w.x);
        c = mix(c, hue > .7 && hue < .85 ? vec3(.2) : vec3(.93), letters * .85);
        dim *= 1. - .3 * band(height, up.y - .02, up.y + .1, w.y);
      }
    }
    dim *= mix(.74, 1., smoothstep(0., 1.6, height));
  }
  float sun = sunlit(v_pos, n);
  c = shaded(c, n, sun) * dim + mirror * (.6 + .4 * sun);
  colour = vec4(veiled(c, ray, distance(v_pos, u_eye)), 1.);
}`,
}

/** Everything painted in flat colours: stops, poles, vehicles, the cab itself. */
export const PAINT_SHADER = {
  vertex: `#version 300 es
uniform mat4 u_matrix, u_model;
in vec3 a_pos;
in vec4 a_normal;
in vec4 a_colour;
out vec3 v_pos, v_normal, v_local;
out vec4 v_colour;
void main() { vec4 p = u_model * vec4(a_pos, 1.); v_pos = p.xyz; v_local = a_pos; v_normal = mat3(u_model) * a_normal.xyz; v_colour = a_colour; gl_Position = u_matrix * p; }`,
  fragment: `${COMMON}${LIGHT}
uniform float u_inside;
in vec3 v_pos, v_normal, v_local;
in vec4 v_colour;
out vec4 colour;
void main() {
  vec3 n = normalize(v_normal), ray = normalize(v_pos - u_eye), c = v_colour.rgb;
  if (dot(n, ray) > 0.) n = -n;
  if (u_inside > .5) {
    // Daylight comes in through the windscreen, ahead and above.
    float w = max(fwidth(v_local.x), fwidth(v_local.y));
    c *= 1. + (noise(v_local.xy * 420. + v_local.z * 300.) - .5) * .10 * fine(.003, w);
    vec3 r = reflect(ray, n);
    c = c * (.50 + .30 * n.z + .34 * max(dot(n, SUN), 0.)) + sky(r) * (.02 + .10 * v_colour.a) * pow(1. - abs(dot(ray, n)), 2.);
    c *= .55 + .45 * smoothstep(-1.4, .2, v_local.z + v_local.y * .5);
    // Only the screens light the cab at night.
    c *= mix(vec3(1. - .22 * u_air.y), vec3(.10, .125, .13), u_air.x);
    colour = vec4(c, 1.);
    return;
  }
  float sun = sunlit(v_pos, n);
  c = shaded(c, n, sun);
  if (v_colour.a > .1) { vec3 r = reflect(ray, n); c = mix(c, mix(vec3(.42, .40, .37) * (1. - .93 * u_air.x), sky(r), smoothstep(.0, .25, r.z)), v_colour.a * (.25 + .6 * pow(1. - abs(dot(ray, n)), 3.))); }
  colour = vec4(veiled(c, ray, distance(v_pos, u_eye)), 1.);
}`,
}

export const TREE_SHADER = {
  vertex: `#version 300 es
uniform mat4 u_matrix;
in vec3 a_pos;
in vec4 a_normal;
in vec4 a_colour;
in vec4 a_tree;
in vec2 a_crown;
out vec3 v_pos, v_normal, v_leaf;
out vec4 v_colour;
void main() {
  float s = sin(a_crown.y), c = cos(a_crown.y);
  mat2 turn = mat2(c, s, -s, c);
  vec3 p = a_pos * vec3(a_crown.x * (.94 + .12 * fract(a_crown.y * 3.7)), a_crown.x * (.94 + .12 * fract(a_crown.y * 5.1)), a_tree.w);
  v_pos = vec3(turn * p.xy, p.z) + a_tree.xyz;
  v_leaf = p + a_crown.y * 10.;
  v_normal = vec3(turn * a_normal.xy, a_normal.z);
  v_colour = vec4(a_colour.rgb * (.86 + .28 * fract(a_crown.y * 7.3)), a_colour.a);
  gl_Position = u_matrix * vec4(v_pos, 1.);
}`,
  fragment: `${COMMON}${LIGHT}${STUFF_CODE}
in vec3 v_pos, v_normal, v_leaf;
in vec4 v_colour;
out vec4 colour;
void main() {
  vec3 n = normalize(v_normal), ray = normalize(v_pos - u_eye), c = v_colour.rgb;
  float far = distance(v_pos, u_eye), sun = sunlit(v_pos, n);
  if (v_colour.a > .5) {
    // Foliage from a photograph, seen along the three axes at two scales: sprays of leaves, then boughs with their shade.
    vec3 k = abs(n), q = v_leaf * .55, r = v_leaf * .16;
    k = k * k / dot(k * k, vec3(1.));
    float small = dot(vec3(turf(q.yz).g, turf(q.xz).g, turf(q.xy).g), k), large = dot(vec3(turf(r.yz).g, turf(r.xz).g, turf(r.xy).g), k);
    float w = length(fwidth(v_leaf)), leaves = clamp(.46 + (small - 1.) * 2.6 * fine(.12, w) + (large - 1.) * 3.4, 0., 1.);
    // Ragged outline: leaves, not a balloon.
    if (abs(dot(n, ray)) < .06 + .95 * leaves * leaves + .25 * leaves) discard;
    c *= .42 + 1.15 * leaves;
    n = normalize(n + (vec3(small, large, leaves + .5) - 1.) * 1.1);
    sun = mix(sun, 1., .25);
  }
  colour = vec4(veiled(shaded(c, n, sun), ray, far), 1.);
}`,
}

/** Pictures standing in the scene: stop names, the screens of the dashboard, and the shade under vehicles. */
export const PANEL_SHADER = {
  vertex: `#version 300 es
uniform mat4 u_matrix;
uniform vec3 u_corner, u_across, u_down, u_eye;
uniform float u_shade;
${PULLED}
out vec2 v_uv;
void main() { v_uv = vec2(gl_VertexID & 1, gl_VertexID >> 1); vec3 p = u_corner + u_across * v_uv.x + u_down * v_uv.y; gl_Position = u_shade > 0. ? pulled(u_matrix, p, u_eye, .45) : u_matrix * vec4(p, 1.); }`,
  fragment: `#version 300 es
precision highp float;
uniform sampler2D u_picture;
uniform float u_shade;
in vec2 v_uv;
out vec4 colour;
void main() {
  if (u_shade > 0.) { vec2 d = smoothstep(vec2(0.), vec2(.22, .1), min(v_uv, 1. - v_uv)); colour = vec4(vec3(.05), u_shade * d.x * d.y); }
  else { colour = texture(u_picture, v_uv); if (colour.a < .02) discard; }
}`,
}

export const DEPTH_SHADER = {
  vertex: `#version 300 es
uniform mat4 u_matrix;
in vec3 a_pos;
in vec4 a_tree;
in vec2 a_crown;
uniform float u_trees;
void main() {
  vec3 p = a_pos;
  if (u_trees > .5) { float s = sin(a_crown.y), c = cos(a_crown.y); p = a_pos * vec3(a_crown.xx, a_tree.w); p.xy = mat2(c, s, -s, c) * p.xy; p += a_tree.xyz; }
  vec4 q = u_matrix * vec4(p, 1.);
  gl_Position = vec4(q.xyz * 2. - 1., 1.);
}`,
  fragment: `#version 300 es
precision mediump float;
void main() {}`,
}

/** Rain between the windscreen and the street. The cab, drawn nearer, hides it. */
export const RAIN_SHADER = {
  vertex: `#version 300 es
void main() { gl_Position = vec4(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1., -1., 1.); }`,
  fragment: `#version 300 es
precision highp float;
uniform vec3 u_air;
uniform vec3 u_fall;
out vec4 colour;
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
void main() {
  vec2 p = gl_FragCoord.xy / u_fall.y;
  float drops = 0.;
  for (int k = 0; k < 3; k++) {
    float size = 1. + float(k) * .75;
    vec2 q = vec2((p.x + p.y * .07) * 46. * size, p.y * 3.2 * size + u_fall.x * (4.6 + float(k)) + hash(vec2(floor((p.x + p.y * .07) * 46. * size), float(k))) * 17.);
    vec2 cell = floor(q), f = fract(q);
    float here = step(1. - .34 * u_air.z, hash(cell + float(k) * 31.)), thin = 1. - smoothstep(.0, .16, abs(f.x - .5));
    drops += here * thin * smoothstep(0., .45, f.y) * smoothstep(1., .75, f.y) * (.34 - .07 * float(k));
  }
  colour = vec4(mix(vec3(.88, .91, .94), vec3(.46, .47, .50), u_air.x), drops);
}`,
}
