import { error, redirect } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

/** Unknown staff pages are 404s (also used to render the 404 for blocked staff APIs). */
export const load: PageServerLoad = ({ params }) => {
	// The Stock page was merged into Products.
	if (params.rest === 'stock') redirect(308, '/staff/products');
	error(404, 'Not Found');
};
