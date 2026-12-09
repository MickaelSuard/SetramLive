export const BOARDING_DETAIL_ZOOM = 17.5

const passenger = `<svg viewBox="0 0 18 24" width="17" height="23" focusable="false">
  <path class="boarding-legs" d="M8 14l-2 7m4-7 3 7" fill="none" stroke="#25313d" stroke-width="2.6" stroke-linecap="round"/>
  <path d="M5 10 3 15m10-5 2 5" fill="none" stroke="#25313d" stroke-width="2" stroke-linecap="round"/>
  <rect x="5" y="7" width="8" height="9" rx="3" fill="currentColor" stroke="#24323b" stroke-width="1"/>
  <circle cx="9" cy="4" r="3" fill="#ffd5a1" stroke="#27303b" stroke-width="1"/>
</svg>`

// Static, decorative markup: there is no passenger-count or door telemetry.
export const boardingMarkup = `<span class="boarding-passenger">${passenger}</span><span class="boarding-passenger">${passenger}</span>`
