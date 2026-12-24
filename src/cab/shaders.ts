import { SUN } from './math'

const vec = (values: readonly number[]) => `vec3(${values.map((v) => v.toFixed(4)).join(',')})`
const COMMON = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
const vec3 SUN = ${vec(SUN)};
uniform vec3 u_eye;
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.), f.x), f.y); }
float cloud(vec2 p) { return .5 * noise(p) + .27 * noise(p * 2.1 + 7.) + .15 * noise(p * 4.3 + 3.) + .08 * noise(p * 8.7); }
vec3 haze(vec3 d) { return mix(vec3(.68, .80, .91), vec3(.90, .89, .85), .5 * pow(max(dot(normalize(vec3(d.xy, .001)), normalize(vec3(SUN.xy, 0.))), 0.), 3.)); }
vec3 sky(vec3 d) { float h = max(d.z, 0.); return mix(haze(d), vec3(.17, .38, .74), 1. - exp(-3.2 * h)); }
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
  vec3 around = mix(vec3(.34, .33, .32), vec3(.45, .51, .61), n.z * .5 + .5);
  return c * (around + vec3(.97, .89, .73) * max(dot(n, SUN), 0.) * sun);
}
vec3 veiled(vec3 c, vec3 ray, float far) { return mix(c, haze(ray), smoothstep(60., 520., far) * .93); }
`

/** Metres by which paint on the ground is brought closer to the eye, for the depth test only: it lies on the land without sinking into it. */
const PULLED = `
vec4 pulled(mat4 m, vec3 p, vec3 eye, float near) {
  vec4 q = m * vec4(p, 1.);
  float far = max(distance(eye, p), .001), f = min(near + far * .012, far * .5) / far;
  return vec4(q.xy, (m * vec4(mix(p, eye, f), 1.)).z / (1. - f), q.w);
}
`
const TURF = `
vec3 lawn(vec2 p, float w) { vec3 c = mix(vec3(.36, .45, .20), vec3(.50, .56, .29), noise(p * .35)); return c * (1. + (noise(p * 9.) - .5) * .5 * fine(.12, w) + (noise(p * 2.3) - .5) * .22); }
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
  if (d.z > .01) { float m = cloud(d.xy / (d.z + .12) * 1.6 + 4.); c = mix(c, vec3(.97, .97, .96), smoothstep(.56, .82, m) * smoothstep(.01, .22, d.z) * .75); }
  float s = max(dot(d, SUN), 0.);
  c += vec3(1., .92, .75) * (.16 * pow(s, 12.) + .5 * pow(s, 900.));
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
  vec3 n = normalize(v_normal), ray = normalize(v_pos - u_eye);
  float wide = max(max(across.x, across.y), .002), grain = (noise(p * 38.) - .5) * fine(.03, wide), stain = noise(p * .55) * .6 + noise(p * .11) * .4;
  vec3 turf = lawn(p, wide), c;
  if (u_cover.z > .5) {
    vec3 seen = photo(p, clamp(log2(wide), 0., 6.));
    float light = dot(seen, vec3(.3, .59, .11)), grass = smoothstep(.042, .105, (seen.g - max(seen.r, seen.b)) / max(light, .2));
    // Paving is never green, though the picture bleeds a little between a lawn and what surrounds it.
    seen.g = min(seen.g, seen.r * .5 + max(seen.r, seen.b) * .49);
    vec3 hard = mix(vec3(light), seen, .8) * (.95 + .10 * stain) * (1. + grain * .4);
    c = mix(hard, turf * clamp(light / .40, .65, 1.35), grass);
  } else c = mix(turf, vec3(.575, .565, .545) * (.9 + .2 * stain) * (1. + grain * .3), smoothstep(.16, .42, v_town + (noise(p * .12) - .5) * .16));
  // Steep banks are never paved.
  c = mix(c, turf * .85, smoothstep(.95, .84, n.z) * .85);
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
void main() {
  float kind = v_kind.x, half_ = v_kind.y / 10., seed = v_kind.w, along = v_uv.x, across = v_uv.y, side = abs(across), alpha = 1.;
  vec2 p = v_pos.xy, w = max(fwidth(v_uv), vec2(.002));
  float wide = max(w.x, w.y), grain = (noise(p * 38.) - .5) * fine(.03, wide), stain = noise(p * .55) * .6 + noise(p * .11) * .4;
  vec3 c, n = vec3(0., 0., 1.);
  float gloss = 0.;
  int flags = int(v_kind.z + .5);
  // How light the real surface is here, whatever stood on it.
  float tone = u_cover.z > .5 ? dot(photo(p, 3.), vec3(.3, .59, .11)) : 0.;
  if (kind < 2.5) {
    vec3 ray = normalize(v_pos - u_eye);
    n = normalize(vec3((noise(p * .9) - .5) * .12, (noise(p * .9 + 9.) - .5) * .12, 1.));
    c = mix(vec3(.20, .27, .25), sky(reflect(ray, n)), .25 + .6 * pow(1. - abs(ray.z), 4.));
  } else if (kind < 3.5) {
    c = mix(vec3(.60, .59, .575), vec3(.66, .625, .57), step(.55, hash(vec2(seed, 2.)))) * (.88 + .22 * stain) * (1. + grain * .35);
    if (tone > 0.) c *= clamp(tone / .56, .82, 1.14);
    c *= 1. - .16 * lines(along, 1.6, .03, w.x) * fine(.05, w.x) - .10 * lines(across + half_, .8, .025, w.y) * fine(.04, w.y);
  } else if (kind < 4.5) c = mix(vec3(.62, .55, .43), vec3(.57, .55, .52), v_kind.z) * (.86 + .28 * stain) * (1. + grain * .5);
  else if (kind < 5.5) {
    c = vec3(.76, .75, .725) * (.93 + .12 * hash(vec2(floor(along), seed))) * (1. - .35 * lines(along, 1., .02, w.x) * fine(.03, w.x));
    // The face of the kerb, on the road side, is what shows its height.
    c *= 1. - .42 * band(side, 0., half_ - .13, w.y);
  } else if (kind < 6.5) {
    c = vec3(.315, .32, .33) * (tone > 0. ? clamp(tone / .43, .85, 1.5) : 1.) * (.86 + .26 * stain) * (1. + grain * .75);
    c = mix(c, c * .86, smoothstep(.72, .76, noise(vec2(along * .16, across * .5) + seed)) * .6);
    c *= 1. - .16 * smoothstep(half_ - .5, half_, side) + .07 * smoothstep(.35, .0, abs(side - half_ * .5 - .75)) + .07 * smoothstep(.35, .0, abs(side - half_ * .5 + .75));
    if (flags == 0) c = mix(c, lawn(p, wide), smoothstep(half_ - .12, half_, side));
  } else if (kind < 7.5) {
    bool oneway = (flags & 1) > 0, large = (flags & 2) > 0, rural = (flags & 4) > 0;
    float dash = lines(along, large || rural ? 13. : 5., 3., w.x);
    alpha = band(side, -1., .06, w.y) * (side < .3 ? dash : 0.);
    if (rural || (large && !oneway)) alpha = max(alpha, band(side, half_ - .28, half_ - .15, w.y) * (rural ? lines(along, 6.5, 3., w.x) : 0.));
    c = vec3(.89, .89, .87);
    alpha *= .92 - .35 * noise(p * 6.);
  } else if (kind < 11.5) {
    if (kind < 8.5) c = vec3(.63, .62, .595) * (.9 + .16 * stain) * (1. + grain * .3) * (1. - .3 * lines(along, 5., .03, w.x) * fine(.05, w.x));
    else if (kind < 9.5) c = lawn(p, wide) * 1.04;
    else if (kind < 10.5) {
      vec2 s = vec2(along / .2 + .5 * mod(floor(across / .14), 2.), across / .14);
      c = vec3(.60, .565, .51) * (.92 + .1 * stain) * (1. + (hash(floor(s)) - .5) * .3 * fine(.14, wide)) * (1. - .3 * max(lines(s.x, 1., .1, w.x / .2), lines(s.y, 1., .12, w.y / .14)) * fine(.05, wide));
    } else c = vec3(.50, .47, .44) * (1. + (noise(p * 14.) - .5) * .8 * fine(.07, wide));
    if (kind > 8.5 && kind < 9.5) alpha = 1. - smoothstep(half_ - .1, half_, side);
  } else if (kind < 12.5) {
    float head = band(across, -.036, .036, w.y), groove = band(side, .036, .085, w.y);
    c = mix(vec3(.12, .12, .13), vec3(.70, .71, .73), head / max(head + groove, .001));
    alpha = min(1., head + groove * .8);
    gloss = head * .5;
  } else {
    c = vec3(.91, .91, .89);
    alpha = lines(across + half_ + .25, 1., .5, w.y) * band(side, 0., half_ - .2, w.y) * band(abs(along), 0., 1.4, w.x) * (.94 - .3 * noise(p * 5.));
  }
  if (alpha < .01) discard;
  vec3 ray = normalize(v_pos - u_eye);
  float sun = sunlit(v_pos, vec3(0., 0., 1.));
  if (kind > 2.5) c = shaded(c, n, sun);
  c += gloss * .5 * sky(reflect(ray, n)) * (.4 + .6 * sun);
  colour = vec4(veiled(c, ray, distance(v_pos, u_eye)), alpha);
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
  fragment: `${COMMON}${LIGHT}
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
    float wide = max(w.x, w.y);
    if (v_params.z > .5) {
      if (material > .5 && material < 1.5) {
        float row = floor(v_uv.y / .34);
        c *= 1. + (hash(vec2(floor(v_uv.x / .21), row)) - .5) * .26 * fine(.21, wide);
        c *= 1. - .28 * lines(v_uv.y, .34, .06, w.y) * fine(.1, w.y) - .18 * lines(v_uv.x, .21, .05, w.x) * fine(.08, w.x);
      } else if (material > 2.5 && material < 3.5) c *= 1. - .22 * lines(v_uv.x, .5, .04, w.x);
      else {
        float row = floor(v_uv.y / .17), slate = floor(v_uv.x / .24 + .5 * mod(row, 2.));
        c *= 1. + (hash(vec2(slate, row) + seed) - .5) * .34 * fine(.17, wide);
        c *= 1. - .30 * lines(v_uv.y, .17, .02, w.y) * fine(.04, w.y);
      }
      float cell = floor(v_uv.x / 4.6), skylight = step(hash(vec2(cell, seed)), .22) * box(vec2(mod(v_uv.x, 4.6), v_uv.y), vec2(1.9, 1.5), vec2(2.7, 2.6), w);
      c = mix(c, vec3(.2, .25, .3), skylight);
      mirror = sky(reflect(ray, n)) * skylight * .5;
    } else c *= .9 + .16 * noise(v_uv * .8);
    c *= .93 + .14 * noise(v_uv * .5 + seed);
  } else if (kind < 2.5) {
    float bay = v_params.x / 20., storey = v_params.y / 20., floors = v_params.z, eave = storey * floors, level = floor(v_uv.y);
    vec2 metres = vec2(v_uv.x * max(bay, 2.75), height), w = max(fwidth(metres), vec2(.003)), p = vec2((fract(v_uv.x) - .5) * bay, height - level * storey);
    float wide = max(w.x, w.y);
    bool brick = material > 3.5 && material < 4.5, stone = material > .5 && material < 2.5;
    if (brick) {
      float row = floor(height / .075), x = metres.x / .23 + .5 * mod(row, 2.);
      c *= 1. + (hash(vec2(floor(x), row)) - .5) * .34 * fine(.075, wide);
      c = mix(c, vec3(.70, .65, .58), .55 * max(lines(height, .075, .012, w.y), lines(x, 1., .05, w.x / .23)) * fine(.03, wide));
    } else if (stone) {
      float row = floor(height / .31), x = metres.x / .62 + .5 * mod(row, 2.);
      c *= 1. + (hash(vec2(floor(x), row) + seed) - .5) * .07 * fine(.31, wide);
      c *= 1. - .10 * max(lines(height, .31, .016, w.y), lines(x, 1., .025, w.x / .62)) * fine(.045, wide);
    } else if (material > 5.5 && material < 6.5) c *= (1. + (hash(vec2(floor(metres.x / .14), seed)) - .5) * .25 * fine(.14, w.x)) * (1. - .3 * lines(metres.x, .14, .015, w.x) * fine(.04, w.x));
    else if (material > 2.5 && material < 3.5) c *= 1. - .16 * lines(height, max(storey, 2.5), .03, w.y) - .10 * lines(metres.x, max(bay, 2.75), .025, w.x);
    else c *= 1. + (noise(metres * 24.) - .5) * .10 * fine(.05, wide);
    c *= .90 + .17 * noise(metres * vec2(.5, .22) + seed) + .04 * noise(metres * 2.2);
    float plinth = band(height, -9., .5, w.y);
    c = mix(c, c * vec3(.70, .69, .68), plinth);
    if (!brick || floors < 5.) c = mix(c, min(c * 1.13 + .03, 1.), .8 * band(height, eave - .3, eave, w.y) + (floors > 1.5 && era < 3. ? .65 * band(height, storey - .12, storey + .05, w.y) : 0.));
    dim *= 1. - .22 * band(height, eave - .55, eave - .3, w.y);
    if (bay > 0. && level > -.5 && level < floors) {
      vec2 column = vec2(floor(v_uv.x), seed), id = vec2(column.x, level) + seed;
      float h = hash(id), high = min(storey - .36, 2.32);
      bool shop = kind > 1.5 && level < .5, door = !shop && level < .5 && hash(id + 7.) < .28;
      bool balcony = !shop && !door && era > 2.5 && floors > 3.5 && level > .5 && hash(column + 31.) < .55;
      vec2 low = shop ? vec2(-bay * .5 + .14, .42) : vec2(door ? -.5 : balcony ? -.8 : era > 2.5 ? -.68 : -.52, door || balcony ? 0. : .92), up = shop ? vec2(bay * .5 - .14, min(storey - .72, 2.55)) : vec2(-low.x, high);
      float surround = box(p, low - vec2(.16, .13), up + vec2(.16, .2), w), hole = box(p, low, up, w);
      if (!shop && era < 3.) c = mix(c, brick ? vec3(.84, .80, .72) : min(c * 1.10 + .05, 1.), surround);
      // The sill casts a line of shadow; the reveal darkens the top of the opening.
      dim *= 1. - .35 * box(p, vec2(low.x - .14, low.y - .30), vec2(up.x + .14, low.y - .13), w) * (door || shop || balcony ? 0. : 1.);
      vec3 r = reflect(ray, n);
      vec3 seen = mix(vec3(.40, .38, .35), sky(r), smoothstep(.16, .30, r.z + .07 * (noise(r.xy * 9. + seed) - .5)));
      vec3 glass = mix(vec3(.10, .115, .13), vec3(.20, .19, .17), h * h);
      if (!shop && h > .45) glass = mix(glass, vec3(.74, .72, .67), .85 * band(abs(p.x), up.x * (.35 + .4 * h), up.x, w.x));
      if (shop) glass = mix(vec3(.30, .26, .20), vec3(.16, .15, .14), smoothstep(.4, 2.4, p.y)) * (.7 + .8 * noise(vec2(metres.x * 2.1, p.y * 2.7) + seed));
      float bars = shop ? max(1. - box(p, low + .05, up - .05, w), band(abs(abs(p.x) - bay * .18), 0., .025, w.x)) : max(band(abs(p.x), 0., .035, w.x), max(1. - box(p, low + .065, up - .065, w), balcony ? 0. : band(p.y, 1.78, 1.82, w.y)));
      vec3 frame = shop ? vec3(.17, .17, .18) : hash(vec2(seed, 23.)) < .8 ? vec3(.87, .87, .84) : vec3(.33, .30, .28);
      if (door) {
        glass = mix(mix(vec3(.18, .26, .31), vec3(.40, .22, .16), hash(vec2(seed, 3.))), vec3(.80, .80, .77), step(.75, hash(vec2(seed, 4.))));
        glass *= 1. - .3 * lines(p.y + .1, .72, .04, w.y) * band(abs(p.x), 0., .4, w.x);
        bars = 0.;
      } else mirror = seen * hole * (1. - bars) * (.18 + .62 * pow(1. - abs(dot(ray, n)), 3.));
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
    colour = vec4(c, 1.);
    return;
  }
  float sun = sunlit(v_pos, n);
  c = shaded(c, n, sun);
  if (v_colour.a > .1) { vec3 r = reflect(ray, n); c = mix(c, mix(vec3(.42, .40, .37), sky(r), smoothstep(.0, .25, r.z)), v_colour.a * (.25 + .6 * pow(1. - abs(dot(ray, n)), 3.))); }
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
  fragment: `${COMMON}${LIGHT}
in vec3 v_pos, v_normal, v_leaf;
in vec4 v_colour;
out vec4 colour;
void main() {
  vec3 n = normalize(v_normal), ray = normalize(v_pos - u_eye), c = v_colour.rgb;
  float far = distance(v_pos, u_eye), sun = sunlit(v_pos, n);
  if (v_colour.a > .5) {
    float w = length(fwidth(v_leaf)), size = 4.2;
    vec3 k = v_leaf * size;
    float a = (noise(k.xy) + noise(k.yz + 5.) + noise(k.zx + 9.)) / 3., b = (noise(k.xy * 3.1) + noise(k.yz * 3.1 + 5.) + noise(k.zx * 3.1 + 9.)) / 3.;
    float leaves = clamp(.5 + (a - .5) * 1.9 * fine(.5, w) + (b - .5) * 2.1 * fine(.16, w), 0., 1.);
    // Ragged outline: leaves, not a balloon.
    if (abs(dot(n, ray)) < .12 + .62 * leaves * fine(.5, w)) discard;
    c *= .50 + .95 * leaves;
    n = normalize(n + (vec3(a, b, leaves) - .5) * 1.4);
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
