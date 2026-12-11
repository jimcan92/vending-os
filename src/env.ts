import { defineEnvVars } from '@sveltejs/kit/env';

export const variables = defineEnvVars({
	VEND_WS_PORT: {
		description: 'Port of the vend-daemon WebSocket on 127.0.0.1 (default 8765).',
		schema: (value) => {
			if (value === undefined || value === '') return 8765;
			const port = Number(value);
			if (!Number.isInteger(port) || port < 1 || port > 65535) {
				throw new Error('VEND_WS_PORT must be a port number');
			}
			return port;
		}
	},
	KIOSK_DB: {
		description: 'SQLite file for staff accounts, sessions, audit log and settings (default ./data/kiosk.db).',
		schema: (value) => (value === undefined || value === '' ? './data/kiosk.db' : value)
	},
	STAFF_REMOTE: {
		description:
			'1 = staff pages and APIs also answer requests from other machines / the tunnel (dev only). Default 0: kiosk (loopback) only, 404 for everyone else.',
		schema: (value) => {
			if (value === undefined || value === '' || value === '0') return false;
			if (value === '1') return true;
			throw new Error('STAFF_REMOTE must be 0 or 1');
		}
	}
});
