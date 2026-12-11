// Client name, logo, colours and accepted bills: see brand.ts.
/** Idle time (no touch, no credit, no vend) before the ads start. */
export const IDLE_MS = 45_000;
/** How long the "Enjoy!" screen stays before returning to the shop. */
export const RESULT_OK_MS = 4_000;
/** How long the "Sorry" screen stays before returning to the shop. */
export const RESULT_FAILED_MS = 8_000;
/** Give up waiting for vend_ok / vend_failed after this long. */
export const VEND_WATCHDOG_MS = 60_000;
