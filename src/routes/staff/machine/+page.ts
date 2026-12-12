import type { PageLoad } from './$types';
import { staffGet } from '#lib/staff-client.ts';
import type { MachineInfo, MotorsInfo } from '#lib/types.ts';

export const load: PageLoad = async ({ fetch }) => {
	const [machine, motors] = await Promise.all([
		staffGet<MachineInfo>(fetch, '/api/staff/machine?logs=100'),
		staffGet<MotorsInfo>(fetch, '/api/staff/motors')
	]);
	return { machine, motors, items: motors.items ?? [] };
};
