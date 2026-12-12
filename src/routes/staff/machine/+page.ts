import type { PageLoad } from './$types';
import { staffGet } from '#lib/staff-client.ts';
import type { Item, MachineInfo } from '#lib/types.ts';

export const load: PageLoad = async ({ fetch }) => {
	const [machine, products] = await Promise.all([
		staffGet<MachineInfo>(fetch, '/api/staff/machine?logs=100'),
		staffGet<{ ok: boolean; items: Item[] }>(fetch, '/api/staff/products')
	]);
	return { machine, items: products.items ?? [] };
};
