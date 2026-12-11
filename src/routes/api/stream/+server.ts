import type { RequestHandler } from './$types';
import { daemon } from '#lib/server/daemon.ts';
import { getSettings, onSettings } from '#lib/server/staff.ts';
import { defaultSettings } from '#lib/settings.ts';

const HEARTBEAT_MS = 15_000;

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
			send('snapshot', { ...d.snapshot(), settings: settingsOrDefault() });
			const off = d.subscribe((msg) =>
				send(msg.type, msg.type === 'snapshot' ? { ...msg.data, settings: settingsOrDefault() } : msg.data)
			);
			const offSettings = onSettings((s) => send('settings', s));
			const hb = setInterval(() => write(': hb\n\n'), HEARTBEAT_MS);

			cleanup = () => {
				if (closed) return;
				closed = true;
				off();
				offSettings();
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
