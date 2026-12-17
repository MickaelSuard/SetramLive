import test from 'node:test'
import assert from 'node:assert/strict'
import * as motion from '../src/utils/vehicle.ts'

const pt=(m,timestamp,bearing=0)=>({lat:48+m/111320,lng:.2,timestamp,bearing})
const route=[pt(0),pt(300)]

test('la première position d’un bus en mouvement reste le point GPS mesuré',()=>{
 const report={...pt(18,100),speed:29,status:'En route'}
 const plan=motion.confirmedBusPlayback?.(undefined,report,report,route)
 assert.equal(plan?.target,report)
 assert.equal(plan?.duration,0)
})

test('entre le dernier mouvement connu et un arrêt, le bus avance jusqu’au relevé sans le dépasser ni s’y téléporter',()=>{
 const previous=pt(18,100), stopped={...pt(35,115),speed:0,dwelling:true}
 const plan=motion.confirmedBusPlayback?.(previous,stopped,previous,route)
 assert.ok(plan?.path && plan.duration>0)
 const positions=[0,.25,.5,.75,1,1.1].map(t=>plan.path(t).lat)
 assert.ok(positions.every((p,i)=>!i||p>=positions[i-1]))
 assert.ok(positions[2]>previous.lat&&positions[2]<stopped.lat)
 assert.ok(Math.abs(positions.at(-1)-stopped.lat)<1e-10)
})

test('une petite correction GPS isolée en arrière ne fait pas reculer le bus',()=>{
 const previous=pt(65,100), jitter={...pt(51,115),speed:12}
 const plan=motion.confirmedBusPlayback?.(previous,jitter,previous,route)
 assert.equal(plan?.target,previous)
 assert.equal(plan?.duration,0)
})

test('un bus qui repart réellement en sens inverse conserve les positions effectivement mesurées',()=>{
 const previous=pt(100,100,180), reversed={...pt(80,115,180),speed:14}
 const plan=motion.confirmedBusPlayback?.(previous,reversed,previous,route)
 assert.equal(plan?.target,reversed)
 assert.ok(plan.duration>0)
 })

 test('un paquet ancien ne change pas la destination de l’animation',()=>{
 const previous=pt(100,115), old=pt(70,110)
 const plan=motion.confirmedBusPlayback(previous,old,pt(90,110),route)
 assert.equal(plan.target,previous)
 assert.equal(plan.ignored,true)
 })

 test('une déviation reste animée entre les positions mesurées sans recollage au tracé',()=>{
 const previous={...pt(80,100),lng:.19}, next={...pt(65,115),lng:.19,bearing:180}
 const plan=motion.confirmedBusPlayback(previous,next,previous,route)
 assert.equal(plan.target,next)
 assert.equal(plan.path,undefined)
 assert.ok(plan.duration>0)
 })
