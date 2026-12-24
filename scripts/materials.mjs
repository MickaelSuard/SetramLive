// Builds the materials of the driver's view from photographs by Poly Haven (CC0, https://polyhaven.com/license): node scripts/materials.mjs <work> public/matieres.webp
// One 512-pixel square per material, one below the other, in the order of STUFF in src/cab/materials.ts. Needs ffmpeg.
// Large stains and overall colour are taken out: streets and houses bring their own, and a repeated stain would show.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { STUFF } from '../src/cab/materials.ts'

const [work, out] = process.argv.slice(2), SIZE = 512, store = `${work}/matieres`, agent = { 'User-Agent': 'SetramLive/1.0 (https://setram-live.vercel.app)' }
mkdirSync(store, { recursive: true })
const ffmpeg = (input, ...options) => { const { status, stdout, stderr } = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...options, 'pipe:1'], { input, maxBuffer: 1 << 28 }); if (status) throw new Error(String(stderr)); return stdout }
const all = Buffer.alloc(SIZE * SIZE * 3 * STUFF.length)
for (const [index, { source, strength = 1, colour = 1, even = false }] of STUFF.entries()) {
  const file = `${store}/${source}.jpg`
  if (!existsSync(file)) {
    const { Diffuse } = await (await fetch(`https://api.polyhaven.com/files/${source}`, { headers: agent })).json()
    writeFileSync(file, Buffer.from(await (await fetch(Diffuse['1k'].jpg.url, { headers: agent })).arrayBuffer()))
  }
  const pixels = ffmpeg(readFileSync(file), '-f', 'mjpeg', '-i', 'pipe:0', '-vf', `scale=${SIZE}:${SIZE}:flags=lanczos`, '-f', 'rawvideo', '-pix_fmt', 'rgb24')
  // Mean over a wide square, wrapping around the edges as the picture does.
  const N = even ? 32 : 16, reach = even ? 1 : 3, coarse = Array.from({ length: N * N }, () => [0, 0, 0]), side = SIZE / N
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) for (let c = 0; c < 3; c++) coarse[Math.floor(y / side) * N + Math.floor(x / side)][c] += pixels[(y * SIZE + x) * 3 + c] / side / side
  const wide = coarse.map((_, k) => [0, 1, 2].map((c) => { let sum = 0; for (let b = -reach; b <= reach; b++) for (let a = -reach; a <= reach; a++) sum += coarse[((Math.floor(k / N) + b + N) % N) * N + (k % N + a + N) % N][c]; return sum / (2 * reach + 1) ** 2 }))
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const u = x / side - .5, v = y / side - .5, i = Math.floor(u), j = Math.floor(v), s = u - i, t = v - j, at = (a, b) => wide[((j + b + N) % N) * N + (i + a + N) % N], p = (y * SIZE + x) * 3
    const ratio = [0, 1, 2].map((c) => pixels[p + c] / Math.max(8, (at(0, 0)[c] * (1 - s) + at(1, 0)[c] * s) * (1 - t) + (at(0, 1)[c] * (1 - s) + at(1, 1)[c] * s) * t)), grey = ratio[0] * .3 + ratio[1] * .59 + ratio[2] * .11
    for (let c = 0; c < 3; c++) all[index * SIZE * SIZE * 3 + p + c] = Math.max(0, Math.min(255, Math.round(127.5 * (1 + (grey + (ratio[c] - grey) * colour - 1) * strength))))
  }
}
writeFileSync(out, ffmpeg(all, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${SIZE}x${SIZE * STUFF.length}`, '-i', 'pipe:0', '-c:v', 'libwebp', '-quality', '62', '-compression_level', '6', '-f', 'webp'))
console.log(`${STUFF.length} matières`)
