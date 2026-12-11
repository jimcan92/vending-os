import type { Handle } from '@sveltejs/kit/hooks';
import { daemon } from '#lib/server/daemon.ts';
import { readSession, staffAllowed } from '#lib/server/staff.ts';

const isStaffPage = (p: string) => p === '/staff' || p.startsWith('/staff/');
const isStaffApi = (p: string) => p === '/api/staff' || p.startsWith('/api/staff/');

export const handle: Handle = async ({ event, resolve }) => {
	event.locals.staff = null;
	event.locals.staffBlocked = false;
	const path = event.url.pathname;
	if (isStaffPage(path) || isStaffApi(path)) {
		if (!staffAllowed(event)) {
			// Not the kiosk (and remote staff access off): answer like a page that does not exist.
			// Staff pages: the /staff layout load throws a 404 and the normal error page renders.
			// Staff APIs: render that same 404 page instead of running the endpoint.
			event.locals.staffBlocked = true;
			if (isStaffPage(path)) return resolve(event);
			// Same path depth as the request, so relative asset links in the page match too.
			const depth = path.split('/').length - 2;
			const res = await event.fetch(`/staff${'/_'.repeat(Math.max(1, depth))}`, {
				headers: { accept: event.request.headers.get('accept') ?? '*/*' }
			});
			return new Response(res.body, { status: 404, headers: res.headers });
		}
		event.locals.staff = readSession(event, () => daemon().doorOpen);
	}
	const response = await resolve(event);
	if (isStaffPage(path) || isStaffApi(path)) response.headers.set('cache-control', 'no-store');
	return response;
};
