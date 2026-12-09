export const IS_BOOKING_CLOSED = false;

// How long a 'locked' station is held while the student pays.
// Ercas docs: "The checkout URL has an expiry time of 90 minutes." We hold the lock
// for that plus a 15-minute margin so a slow payment is never released mid-checkout.
// After this, releaseExpiredLocks() in src/utils/cleanup.ts asks Ercas one last
// time and then frees the booking's stations; the booking limit stops counting them.
export const LOCK_TIMEOUT_MS = 105 * 60 * 1000; // 105 minutes
