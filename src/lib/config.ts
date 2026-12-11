// Client name, logo, colours and accepted bills: see brand.ts.
/** Default idle time (no touch, no credit, no vend) before the ads start. Editable in staff Settings. */
export const IDLE_MS = 45_000;
/** Default for how long the "Enjoy!" screen stays (the "Sorry" screen stays twice as long). Editable in staff Settings. */
export const RESULT_OK_MS = 4_000;
/** Give up waiting for vend_ok / vend_failed after this long. */
export const VEND_WATCHDOG_MS = 60_000;
