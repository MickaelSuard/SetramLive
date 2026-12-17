import test from 'node:test'
import assert from 'node:assert/strict'
import * as motion from '../src/utils/vehicle.ts'

const pt=(m,bearing=0)=>({lat:48+m/111320,lng:.2,bearing})
const route=[pt(0),pt(300)]

test('un bus ne repart pas en arrière quand la prédiction a devancé un relevé en progression',()=>{
 const drawn=pt(60), last=pt(5), gps={...pt(35),speed:12}
 const update=motion.busSyncAdjustment?.(route,last,gps,drawn,pt(52,180),pt(70,180))
 assert.ok(update && !update.reanchor)
 assert.equal(update.correction,drawn)
 assert.equal(update.target.lat,pt(70).lat)
})

test('un arrêt confirmé recale le bus sans animer un demi-tour',()=>{
 const gps={...pt(35,180),speed:0,dwelling:true}
 const update=motion.busSyncAdjustment?.(route,pt(5),gps,pt(60),gps,gps)
 assert.equal(update?.reanchor,true)
 assert.equal(update?.target,gps)
})

test('une correction GPS isolée en arrière ne fait pas reculer le bus en circulation',()=>{
 const drawn=pt(49), last=pt(45), gps={...pt(29,180),speed:16}
 const update=motion.busSyncAdjustment?.(route,last,gps,drawn,gps,pt(43))
 assert.equal(update?.reanchor,false)
 assert.equal(update?.target,drawn)
})

test('une vraie inversion de sens ou une déviation n’est pas assimilée à du retard GPS',()=>{
 const gps={...pt(35,180),speed:16}
 assert.equal(motion.busSyncAdjustment?.(route,pt(140),gps,pt(145),gps,gps),undefined)
 assert.equal(motion.busSyncAdjustment?.(route,pt(20),{...gps,lng:.19},pt(50),gps,gps),undefined)
})
