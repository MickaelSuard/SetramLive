import { useEffect } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import { rideAlarm } from '../utils/ride'
import type { Ride, RideState } from '../utils/ride'
import { allowRing, ring } from '../utils/ring'

const ARRIVED_MS = 60_000
/** A vehicle sent another way will not come back to this trip. */
const OVER_S = 1_800

/** Rings when it is time to get off, whatever is on the screen, and ends the ride once arrived. */
export function useRide(ride: Ride | null, setRide: Dispatch<SetStateAction<Ride | null>>, state: RideState | undefined, now: number, dueAt?: number) {
  const step = state?.step, alarm = state && rideAlarm(state, now, dueAt), rung = Boolean(alarm && ride?.rung?.includes(alarm)), over = step === 'changed' && dueAt !== undefined && now > dueAt + OVER_S
  useEffect(() => { if (step === 'next') setRide((one) => one && !one.near ? { ...one, near: true } : one) }, [step, setRide])
  useEffect(() => {
    if (!alarm || rung) return
    const tell = () => { if (ring()) setRide((one) => one && { ...one, rung: [...one.rung ?? [], alarm] }) }
    tell()
    // Loaded again on the way, the page has lost its right to make sounds: the next touch anywhere gives it back.
    const again = () => { allowRing(); tell() }
    window.addEventListener('pointerup', again, { once: true })
    return () => window.removeEventListener('pointerup', again)
  }, [alarm, rung, setRide])
  useEffect(() => { if (step !== 'arrived') return; const timer = window.setTimeout(() => setRide(null), ARRIVED_MS); return () => window.clearTimeout(timer) }, [step, setRide])
  useEffect(() => { if (over) setRide(null) }, [over, setRide])
}
