import type { RequestHandler } from './$types';
import { daemon } from '#lib/server/daemon.ts';
import { brain } from '#lib/server/kiosk-brain.ts';
import { onProducts, shopCatalog } from '#lib/server/products.ts';
import { getSettings, onSettings } from '#lib/server/staff.ts';
import { defaultSettings } from '#lib/settings.ts';

const HEARTBEAT_MS = 15_000;

function catalog() {
	try {
		return shopCatalog(daemon().controllerState?.machine ?? null);
	} catch (e) {
		console.error('[products] read failed:', (e as Error).message);
		return [];
	}
}

function settingsOrDefault() {
	try {
		return getSettings();
	} catch (e) {
		console.error('[settings] read failed:', (e as Error).message);
		return defaultSettings();
	}
}

export const GET: RequestHandler = ({ request }) => {
	const d = daemon();
	const enc = new TextEncoder();
	let cleanup = () => {};

	const stream = new ReadableStream<Uint8Array>({
		start(controller) {
			let closed = false;
			const write = (text: string) => {
				if (closed) return;
				try {
					controller.enqueue(enc.encode(text));
				} catch {
					cleanup();
				}
			};
			const send = (event: string, data: unknown) =>
				write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

			write('retry: 2000\n\n');
			const full = () => ({ ...d.snapshot(), settings: settingsOrDefault(), products: catalog(), staff: brain().staffActive });
			send('snapshot', full());
			const off = d.subscribe((msg) => send(msg.type, msg.type === 'snapshot' ? full() : msg.data));
			const offSettings = onSettings((s) => send('settings', s));
			const offProducts = onProducts(() => send('products', catalog()));
			const offStaff = brain().onStaff((active) => send('staff', { active }));
			// This screen counts for bill acceptance while it is connected.
			const releaseScreen = brain().addScreen();
			const hb = setInterval(() => write(': hb\n\n'), HEARTBEAT_MS);

			cleanup = () => {
				if (closed) return;
				closed = true;
				off();
				offSettings();
				offProducts();
				offStaff();
				releaseScreen();
				clearInterval(hb);
				try {
					controller.close();
				} catch {
					/* already closed */
				}
			};
			request.signal.addEventListener('abort', () => cleanup());
		},
		cancel() {
			cleanup();
		}
	});

	return new Response(stream, {
		headers: {
			'content-type': 'text/event-stream',
			'cache-control': 'no-cache, no-transform',
			connection: 'keep-alive',
			'x-accel-buffering': 'no'
		}
	});
};
