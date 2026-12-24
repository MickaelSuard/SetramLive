import { formatDelay, punctuality } from '../utils/punctuality'

export function Delay({ minutes }: { minutes?: number }) {
  return minutes === undefined ? null : <span className="delay" data-state={punctuality(minutes)}>{formatDelay(minutes)}</span>
}
