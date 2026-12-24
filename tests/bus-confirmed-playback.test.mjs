import test from 'node:test'
import assert from 'node:assert/strict'
import { confirmedSegment } from '../src/utils/vehicle.ts'

const pt=(m,timestamp,bearing=0)=>({lat:48+m/111320,lng:.2,timestamp,bearing})
const route=[pt(0),pt(900)]

test('un écart de 700 m en 10 s est une erreur GPS, pas un trajet à 250 km/h',()=>{
 assert.equal(confirmedSegment(pt(0,100),pt(700,110),route),undefined)
 assert.ok(confirmedSegment(pt(0,100),pt(500,130),route)?.path,'60 km/h pendant 30 s reste un trajet')
})
test('une branche ambiguë n’est pas traversée en diagonale',()=>{
 const u=[pt(0),{...pt(0),lng:.202},{...pt(45),lng:.202},pt(45)]
 assert.equal(confirmedSegment(pt(0,100),pt(45,115),u),undefined)
})
test('jusqu’à un arrêt, le bus avance sans dépasser le relevé ni reculer',()=>{
 const previous=pt(18,100), stopped={...pt(35,115),speed:0,dwelling:true}
 const {path}=confirmedSegment(previous,stopped,route)
 const positions=[0,.25,.5,.75,1,1.1].map(t=>path(t).lat)
 assert.ok(positions.every((p,i)=>!i||p>=positions[i-1]))
 assert.ok(Math.abs(positions.at(-1)-stopped.lat)<1e-10)
})
test('une petite correction GPS isolée en arrière vaut « resté sur place »',()=>{
 assert.equal(confirmedSegment(pt(65,100),{...pt(51,115),speed:12},route).stay,true)
})
test('un bus qui repart réellement en sens inverse est suivi',()=>{
 assert.ok(confirmedSegment(pt(100,100,180),{...pt(80,115,180),speed:14},route))
})
test('une déviation est tracée en ligne droite entre les positions mesurées',()=>{
 const segment=confirmedSegment({...pt(80,100),lng:.19},{...pt(65,115),lng:.19,bearing:180},route)
 assert.ok(segment); assert.equal(segment.path,undefined)
})
