import type { PageLoad } from './$types';
import { staffGet } from '#lib/staff-client.ts';
import type { Snapshot } from '#lib/types.ts';

export const load: PageLoad = async ({ fetch }) => ({
	machine: await staffGet<Snapshot & { ok: boolean; logs: { ts: number; text: string }[] | null }>(
		fetch,
		'/api/staff/machine?logs=100'
	)
});
