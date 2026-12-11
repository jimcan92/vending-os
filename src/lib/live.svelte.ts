// Effective kiosk settings in the browser, kept up to date by the /api/stream snapshot and
// `settings` events (and the staff pages after a save). Read it inside components/effects.
import { defaultSettings, type KioskSettings } from './settings';

export const live = $state<{ settings: KioskSettings }>({ settings: defaultSettings() });

export function setLiveSettings(s: KioskSettings | null | undefined): void {
	if (s) live.settings = s;
}
