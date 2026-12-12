// Browser side of product photo upload: check the file, shrink it and re-encode it as WebP
// (drops camera metadata, keeps transparency) before it is sent. The server checks it again.
export const PHOTO_ACCEPT = 'image/png,image/webp,image/jpeg';
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_SIDE = 800;

export async function preparePhoto(file: File): Promise<Blob> {
	if (!/^image\/(png|webp|jpeg)$/.test(file.type)) throw new Error('Pick a PNG, WebP or JPEG picture.');
	if (file.size > MAX_BYTES) throw new Error('That picture is over 2 MB. Pick a smaller one.');
	let bmp: ImageBitmap;
	try {
		bmp = await createImageBitmap(file);
	} catch {
		throw new Error('That file is not a picture this screen can read.');
	}
	const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
	const canvas = document.createElement('canvas');
	canvas.width = Math.max(1, Math.round(bmp.width * scale));
	canvas.height = Math.max(1, Math.round(bmp.height * scale));
	const ctx = canvas.getContext('2d');
	if (!ctx) throw new Error('Could not prepare the picture.');
	ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
	bmp.close();
	const encode = (type: string, q?: number) => new Promise<Blob | null>((res) => canvas.toBlob(res, type, q));
	let blob = await encode('image/webp', 0.86);
	if (!blob || blob.type !== 'image/webp') blob = await encode('image/png');
	if (!blob) throw new Error('Could not prepare the picture.');
	if (blob.size > MAX_BYTES) throw new Error('That picture is still over 2 MB after shrinking.');
	return blob;
}

export async function uploadPhoto(slot: number, blob: Blob): Promise<{ ok: boolean; err?: string; message?: string; items?: unknown }> {
	try {
		const res = await fetch(`/api/staff/products/photo?slot=${slot}`, {
			method: 'POST',
			headers: { 'content-type': blob.type },
			body: blob
		});
		return ((await res.json().catch(() => null)) as { ok: boolean; err?: string; message?: string } | null) ?? { ok: false, err: `http_${res.status}` };
	} catch {
		return { ok: false, err: 'network' };
	}
}
