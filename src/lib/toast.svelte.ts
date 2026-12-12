// One small toast for the staff pages (mounted once in the staff layout by Toast.svelte).
// A new toast replaces the current one. Success hides after 2.5 s, errors after 4 s, and a
// toast with an action (Undo) after 5 s.
import { untrack } from 'svelte';

export interface ToastAction {
	label: string;
	run: () => void | Promise<void>;
}

export interface ToastMsg {
	id: number;
	ok: boolean;
	text: string;
	action?: ToastAction;
}

class Toasts {
	current = $state<ToastMsg | null>(null);
	/** > 0 while something sits on the bottom edge (a save bar, the editor footer): toasts go higher. */
	lifts = $state(0);
}

export const toasts = new Toasts();

let seq = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

export function toast(text: string, opts: { ok?: boolean; action?: ToastAction; ms?: number } = {}): void {
	const ok = opts.ok ?? true;
	const t: ToastMsg = { id: ++seq, ok, text, action: opts.action };
	toasts.current = t;
	clearTimeout(timer);
	timer = setTimeout(() => {
		if (toasts.current?.id === t.id) toasts.current = null;
	}, opts.ms ?? (opts.action ? 5000 : ok ? 2500 : 4000));
}

export const toastError = (text: string) => toast(text, { ok: false });

export function dismissToast(): void {
	clearTimeout(timer);
	toasts.current = null;
}

/** Call on mount (returns the cleanup): raise toasts above a bar on the bottom edge. */
export function liftToasts(): () => void {
	// Untracked: called from an $effect, which must not depend on the count it changes.
	untrack(() => toasts.lifts++);
	return () => untrack(() => toasts.lifts--);
}
