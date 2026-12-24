/** Photographed materials, in the order they are stacked in `public/matieres.webp`. `size` is what one picture covers, in metres. */
export const STUFF: ReadonlyArray<{ name: string; source: string; size: number; strength?: number; colour?: number; /** Also takes out stains of half a metre. */ even?: boolean }> = [
  { name: 'ASPHALT', source: 'asphalt_04', size: 2.6, strength: 1.15, colour: .5, even: true },
  { name: 'SLABS', source: 'concrete_pavement_02', size: 1.8, strength: 1, colour: .4 },
  { name: 'PAVERS', source: 'pavement_03', size: 2, strength: .8, colour: .3 },
  { name: 'SETTS', source: 'patterned_cobblestone', size: 2.5, strength: .8, colour: .4 },
  { name: 'TURF', source: 'leafy_grass', size: 1.7, strength: 1.1, colour: .35, even: true },
  { name: 'CONCRETE', source: 'concrete_floor_02', size: 2.4, strength: .7, colour: .4, even: true },
  { name: 'RENDER', source: 'painted_plaster_wall', size: 2, strength: 1, colour: .4, even: true },
  { name: 'ASHLAR', source: 'sandstone_blocks_08', size: 2.4, strength: 1.1, colour: .5 },
  { name: 'BRICK', source: 'red_brick', size: 1.4, strength: .9, colour: .6 },
  { name: 'SLATE', source: 'roof_slates_03', size: 2.8, strength: .9, colour: .5 },
  { name: 'TILES', source: 'ceramic_roof_01', size: 3.2, strength: .9, colour: .5 },
]
export const STUFF_SIZE = 512
/** One function per material: give it metres, it answers 1 on average, to be multiplied by a colour. */
export const STUFF_CODE = `precision highp sampler2DArray;\nuniform sampler2DArray u_stuff;\n` + STUFF.map(({ name, size }, k) => `vec3 ${name.toLowerCase()}(vec2 m) { return texture(u_stuff, vec3(m * ${(1 / size).toFixed(4)}, ${k}.)).rgb * 2.; }`).join('\n') + '\n'
