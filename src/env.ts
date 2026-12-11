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
	}
});
