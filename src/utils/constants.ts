export const IS_BOOKING_CLOSED = false;

// How long a 'locked' station is held while the student pays.
// After this, releaseExpiredLocks() in src/utils/cleanup.ts frees it and the booking limit stops counting it.
export const LOCK_TIMEOUT_MS = 15 * 60 * 1000; // 15 minutes
