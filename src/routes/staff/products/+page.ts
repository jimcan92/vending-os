import type { PageLoad } from './$types';
import { staffGet } from '#lib/staff-client.ts';
import type { Item } from '#lib/types.ts';

export interface ProductsData {
	ok: boolean;
	items: Item[];
	cols: number;
	canEdit: boolean;
}

export const load: PageLoad = async ({ fetch }) => ({
	products: await staffGet<ProductsData>(fetch, '/api/staff/products')
});
