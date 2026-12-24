import test from 'node:test'
import assert from 'node:assert/strict'
import * as motion from '../src/utils/vehicle.ts'
import { findRailPath } from '../src/utils/tramRails.ts'
import railPaths from '../src/constants/tramRailPaths.json' with { type: 'json' }

const fix=(m,e,t)=>({lat:48+m/111320,lng:.2+e/74500,timestamp:t})
const rail=[fix(0,0),fix(600,0)]

test('la position confirmée du tram est projetée sur la voie, pas en bord de voie GPS',()=>{
 const raw=fix(90,22,10)
 const matched=motion.matchTramFix?.(rail,raw)
 assert.ok(matched && Math.abs(matched.lng-.2)<1e-10)
 assert.equal(matched.timestamp,10)
})

test('un mauvais relevé lointain ou en arrière ne devient pas un trajet sur les rails',()=>{
 const last=fix(160,0,10)
 assert.equal(motion.matchTramFix?.(rail,fix(180,120,20),last),undefined)
 assert.equal(motion.matchTramFix?.(rail,fix(50,0,20),last),undefined)
 assert.ok(motion.matchTramFix?.(rail,fix(220,0,20),last))
})

test('entre deux relevés sur voie confirmée, le tram part de l’un et arrive à l’autre',()=>{
 const last=fix(160,0,10), next=fix(195,0,20)
 const {path}=motion.confirmedSegment(last,next,rail,true)
 assert.ok(Math.abs(path(0).lat-last.lat)<1e-10)
 assert.ok(Math.abs(path(1).lat-next.lat)<1e-10)
 const coordinates = ({lat,lng})=>[lat,lng]
 assert.deepEqual(coordinates(path(10)),coordinates(path(1)))
})

test('la voie est reconnue par sa géométrie et son sens, quel que soit l’identifiant du tracé',()=>{
 const out=[fix(0,0),fix(400,0),fix(400,300)], back=[...out].reverse().map(p=>({...p,lng:p.lng+4/74500}))
 const rails=new Map([['T1:0',out],['T1:1',back],['T2:0',out]])
 assert.equal(findRailPath('T1',[fix(2,1),fix(399,2),fix(401,290)],rails),out)
 assert.equal(findRailPath('T1',[fix(401,290),fix(399,2),fix(2,1)],rails),back)
 assert.equal(findRailPath('T1',[fix(0,0),fix(200,60),fix(400,300)],rails),undefined,'service dévié : tracé GTFS conservé')
 assert.equal(findRailPath('C4',out,rails),undefined)
})

test('un écart GPS de rue étroite n’interrompt pas un tram déjà suivi, mais ne sert pas à le placer la première fois',()=>{
 const last=fix(160,0,10)
 const matched=motion.matchTramFix(rail,fix(240,70,20),last)
 assert.ok(matched && Math.abs(matched.lng-.2)<1e-10 && matched.lat>last.lat)
 assert.equal(motion.matchTramFix(rail,fix(240,70,20)),undefined)
 assert.equal(motion.matchTramFix(rail,fix(590,70,20),last),undefined,'430 m en 10 s : invraisemblable')
})

test('aucune voie cartographiée ne revient sur ses pas : un tram s’y bloquerait ou ferait demi-tour',()=>{
 const step=(a,b)=>[(b[1]-a[1])*Math.cos(a[0]*Math.PI/180),b[0]-a[0]]
 for(const [id,path] of Object.entries(railPaths)){
  const steps=path.slice(1).map((point,i)=>step(path[i],point)).filter(([x,y])=>Math.hypot(x,y)*111320>.3)
  steps.slice(1).forEach(([x,y],i)=>assert.ok(x*steps[i][0]+y*steps[i][1]>0,`${id} fait demi-tour à l’étape ${i+1}`))
 }
})
