// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
import type { StaffSession } from '#lib/server/staff.ts';

declare global {
	namespace App {
		// interface Error {}
		interface Locals {
			/** Staff session of this request (only resolved on /staff and /api/staff paths). */
			staff: StaffSession | null;
			/** Staff path requested from outside the kiosk with STAFF_REMOTE=0: answer 404. */
			staffBlocked: boolean;
		}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}
}

export {};
