import test from 'node:test'
import assert from 'node:assert/strict'
import * as motion from '../src/utils/vehicle.ts'

const pt=(m,timestamp,bearing=0)=>({lat:48+m/111320,lng:.2,timestamp,bearing})
const route=[pt(0),pt(900)]

test('un affichage en retard suit le virage long confirmé par deux relevés sur la même course',()=>{
 const bend=pt(500)
 const previous={...bend,lng:.204,timestamp:100}, next={...previous,lng:.206,timestamp:115}
 const course=[pt(0),bend,next]
 for(const rail of [false,true]){
  const plan=motion.confirmedVehiclePlayback(previous,next,pt(0),course,{rail})
  const mid=plan.path?.(.5)
  assert.ok(mid && Math.abs(mid.lng-bend.lng)<1e-10)
  assert.ok(plan.duration>=55000)
 }
})

test('un tram à quai après un grand écart GPS avance vers le relevé à une vitesse bornée',()=>{
 const previous=pt(0,100), next={...pt(500,110),speed:0,dwelling:true}
 const plan=motion.confirmedVehiclePlayback?.(previous,next,previous,route,{rail:true})
 assert.ok(plan?.path && plan.duration>=30000)
 assert.ok(plan.path(.5).lat>previous.lat&&plan.path(.5).lat<next.lat)
 assert.ok(Math.abs(plan.path(1).lat-next.lat)<1e-10)
})

test('le chargement des données de ligne ne réinitialise pas un véhicule déjà affiché',()=>{
 const before={...pt(0,100),id:'303',tripId:'t'}, next={...pt(150,115),id:'303',tripId:'t',route:{type:'Bus'}}
 assert.equal(motion.samePlaybackVehicle?.(before,next),true)
 assert.equal(motion.samePlaybackVehicle?.(before,{...next,id:'304'}),false)
})

test('un écart de 700 m ne se transforme pas en trajet à 315 km/h',()=>{
 const previous=pt(0,100), next=pt(700,110)
 const plan=motion.confirmedVehiclePlayback(previous,next,previous,route)
 assert.ok(plan.duration >= 42000, `durée : ${plan.duration} ms`)
 assert.equal(plan.target,next)
})

test('une branche ambiguë ne téléporte pas le bus au nouveau relevé',()=>{
 const u=[pt(0),{...pt(0),lng:.202},{...pt(45),lng:.202},pt(45)]
 const plan=motion.confirmedVehiclePlayback(pt(0,100),pt(45,115),pt(0,100),u)
 assert.equal(plan.ignored,true)
})

test('une frame retardée ne fait pas rattraper tout le temps perdu en un seul pas',()=>{
 const elapsed=motion.advanceBusClock?.(1000,600)
 assert.equal(elapsed,1300)
 assert.equal(motion.advanceBusClock(1000,50),1050)
})

test('des images espacées de 250 ms ne ralentissent pas durablement le déplacement',()=>{
 const hold=Array.from({length:60},()=>250).reduce(motion.advanceBusClock,0)
 assert.equal(hold,15000)
})

test('la première position d’un bus en mouvement reste le point GPS mesuré',()=>{
 const report={...pt(18,100),speed:29,status:'En route'}
 const plan=motion.confirmedVehiclePlayback?.(undefined,report,report,route)
 assert.equal(plan?.target,report)
 assert.equal(plan?.duration,0)
})

test('entre le dernier mouvement connu et un arrêt, le bus avance jusqu’au relevé sans le dépasser ni s’y téléporter',()=>{
 const previous=pt(18,100), stopped={...pt(35,115),speed:0,dwelling:true}
 const plan=motion.confirmedVehiclePlayback?.(previous,stopped,previous,route)
 assert.ok(plan?.path && plan.duration>0)
 const positions=[0,.25,.5,.75,1,1.1].map(t=>plan.path(t).lat)
 assert.ok(positions.every((p,i)=>!i||p>=positions[i-1]))
 assert.ok(positions[2]>previous.lat&&positions[2]<stopped.lat)
 assert.ok(Math.abs(positions.at(-1)-stopped.lat)<1e-10)
})

test('une petite correction GPS isolée en arrière ne fait pas reculer le bus',()=>{
 const previous=pt(65,100), jitter={...pt(51,115),speed:12}
 const plan=motion.confirmedVehiclePlayback?.(previous,jitter,previous,route)
 assert.equal(plan?.target,previous)
 assert.equal(plan?.duration,0)
})

test('un bus qui repart réellement en sens inverse conserve les positions effectivement mesurées',()=>{
 const previous=pt(100,100,180), reversed={...pt(80,115,180),speed:14}
 const plan=motion.confirmedVehiclePlayback?.(previous,reversed,previous,route)
 assert.equal(plan?.target,reversed)
 assert.ok(plan.duration>0)
 })

 test('un paquet ancien ne change pas la destination de l’animation',()=>{
 const previous=pt(100,115), old=pt(70,110)
 const plan=motion.confirmedVehiclePlayback(previous,old,pt(90,110),route)
 assert.equal(plan.target,previous)
 assert.equal(plan.ignored,true)
 })

 test('une déviation reste animée entre les positions mesurées sans recollage au tracé',()=>{
 const previous={...pt(80,100),lng:.19}, next={...pt(65,115),lng:.19,bearing:180}
 const plan=motion.confirmedVehiclePlayback(previous,next,previous,route)
 assert.equal(plan.target,next)
 assert.equal(plan.path,undefined)
 assert.ok(plan.duration>0)
 })
