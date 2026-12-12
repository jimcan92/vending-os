// Motor results (host protocol v2 `motor` field) and what they mean for a slot's health.
// Shared by the server (slot_health) and the staff pages.

/** Panel text per motor code, as the firmware words it (vmcu MOTOR_FAULT_DISPLAY_NOTES.md). */
export const MOTOR_TEXT: Record<string, string> = {
	'no-feedback': 'NO MOTOR FEEDBACK',
	timeout: 'MOTOR TIMEOUT',
	'no-spin': 'MOTOR DID NOT TURN',
	cancelled: 'MOTOR STOPPED',
	start_failed: 'MOTOR COULD NOT START'
};

export const motorText = (motor: string | null | undefined) =>
	(motor && MOTOR_TEXT[motor]) || (motor ? `MOTOR FAULT (${motor})` : 'MOTOR FAULT');

/**
 * Does a failed run say the slot's motor is faulty? `cancelled` is an operator stop (console /
 * OFF command), not the slot's fault. `ok` is not a fault. Anything else (`timeout`,
 * `no-feedback`, `no-spin`, or a code we do not know yet) is.
 */
export const isMotorFault = (motor: string | null | undefined) => motor !== 'ok' && motor !== 'cancelled';
