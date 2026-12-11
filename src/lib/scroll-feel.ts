// Rubber-band bounce for a scroll container (iOS-style), as a Svelte attachment:
//   <div class="overflow-y-auto" {@attach scrollFeel()}>…</div>
// Dragging past the top/bottom (touch, or mouse-drag on the kiosk) moves the content with the
// finger under increasing resistance (translateY); on release it springs back with a slight
// overshoot. A wheel/trackpad hitting the end gives a small nudge, then the same spring.
// The transform goes on the container's first element child; transform only, passive
// listeners. With nested scroll areas the innermost one owns the gesture.
// Off for prefers-reduced-motion. Mouse drags also scroll the container (no scrollbars here)
// and swallow the click that ends a drag.
import type { Attachment } from 'svelte/attachments';

const MAX_PX = 80;
const SPRING = 'transform 420ms cubic-bezier(0.34, 1.56, 0.64, 1)';
const WHEEL_IDLE_MS = 120;
const DRAG_START_PX = 6;

type Owned = Event & { __scrollFeel?: true };

/** Damped displacement: follows the finger at first, then resists; never above MAX_PX. */
function damp(x: number, h: number): number {
	const d = (1 - 1 / ((x * 0.55) / h + 1)) * h;
	return Math.min(MAX_PX, d);
}

export function scrollFeel(): Attachment<HTMLElement> {
	return (node) => {
		const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
		let edge: 'top' | 'bottom' | null = null;
		let over = 0; // finger travel past the edge, px
		let target: HTMLElement | null = null;
		let lastY: number | null = null;
		let wheelTimer: ReturnType<typeof setTimeout> | null = null;

		const atTop = () => node.scrollTop <= 0;
		const atBottom = () => node.scrollTop + node.clientHeight >= node.scrollHeight - 1;

		function apply(): void {
			target = node.firstElementChild as HTMLElement | null;
			if (!target) return;
			const d = damp(over, node.clientHeight || 600);
			target.style.transition = 'none';
			target.style.transform = `translate3d(0, ${edge === 'top' ? d : -d}px, 0)`;
		}

		function release(): void {
			const t = target;
			edge = null;
			over = 0;
			lastY = null;
			if (!t || !t.style.transform) return;
			t.style.transition = SPRING;
			t.style.transform = '';
			const done = () => {
				if (!t.style.transform) t.style.transition = '';
				t.removeEventListener('transitionend', done);
			};
			t.addEventListener('transitionend', done);
		}

		/** One drag step to finger position y. `manual`: also scroll (mouse drags). */
		function dragTo(y: number, manual: boolean): void {
			if (lastY === null) {
				lastY = y;
				return;
			}
			const dy = y - lastY;
			lastY = y;
			if (!dy) return;
			if (edge) {
				const was = edge;
				over += was === 'top' ? dy : -dy;
				if (over > 0) return apply();
				// Back inside: drop the bounce, keep scrolling normally.
				const rest = -over;
				release();
				lastY = y;
				if (manual) node.scrollTop += was === 'top' ? rest : -rest;
				return;
			}
			if (manual) {
				const before = node.scrollTop;
				node.scrollTop -= dy;
				const moved = before - node.scrollTop; // what the scroll actually took
				const left = dy + moved;
				if (left > 0 && atTop()) {
					edge = 'top';
					over = left;
					apply();
				} else if (left < 0 && atBottom()) {
					edge = 'bottom';
					over = -left;
					apply();
				}
				return;
			}
			// Touch: the browser scrolls; we only take over once it is pinned at an edge.
			if (dy > 0 && atTop()) {
				edge = 'top';
				over = dy;
				apply();
			} else if (dy < 0 && atBottom()) {
				edge = 'bottom';
				over = -dy;
				apply();
			}
		}

		// A nested area that has nothing to scroll leaves the gesture to the area around it.
		const passOn = () =>
			node.scrollHeight <= node.clientHeight + 1 && !!node.parentElement?.closest('.scroll-area');
		const claim = (e: Event) => {
			const o = e as Owned;
			if (o.__scrollFeel || passOn()) return false;
			o.__scrollFeel = true;
			return !reduced.matches;
		};

		// ---- touch
		let touching = false;
		const onTouchStart = (e: TouchEvent) => {
			touching = claim(e) && e.touches.length === 1;
			if (!touching) return;
			if (wheelTimer) clearTimeout(wheelTimer);
			lastY = e.touches[0]!.clientY;
		};
		const onTouchMove = (e: TouchEvent) => {
			if (touching && e.touches.length === 1) dragTo(e.touches[0]!.clientY, false);
		};
		const onTouchEnd = () => {
			if (!touching) return;
			touching = false;
			release();
		};

		// ---- mouse drag (kiosk driven by a mouse, or a touchscreen reporting as mouse)
		let mouseStart: number | null = null;
		let dragging = false;
		const onPointerDown = (e: PointerEvent) => {
			if (e.pointerType !== 'mouse' || e.button !== 0) return;
			if ((e as Owned).__scrollFeel || passOn()) return;
			(e as Owned).__scrollFeel = true;
			mouseStart = e.clientY;
			dragging = false;
			window.addEventListener('pointermove', onPointerMove, { passive: true });
			window.addEventListener('pointerup', onPointerUp);
			window.addEventListener('pointercancel', onPointerUp);
		};
		const onPointerMove = (e: PointerEvent) => {
			if (mouseStart === null) return;
			if (!dragging) {
				if (Math.abs(e.clientY - mouseStart) < DRAG_START_PX) return;
				dragging = true;
				lastY = e.clientY;
				return;
			}
			if (reduced.matches) {
				// Still scroll, just no bounce.
				if (lastY !== null) node.scrollTop -= e.clientY - lastY;
				lastY = e.clientY;
				return;
			}
			dragTo(e.clientY, true);
		};
		const onPointerUp = () => {
			window.removeEventListener('pointermove', onPointerMove);
			window.removeEventListener('pointerup', onPointerUp);
			window.removeEventListener('pointercancel', onPointerUp);
			mouseStart = null;
			if (dragging) {
				// The click that ends a drag must not press a card.
				const swallow = (ev: Event) => {
					ev.stopPropagation();
					ev.preventDefault();
				};
				node.addEventListener('click', swallow, { capture: true, once: true });
				setTimeout(() => node.removeEventListener('click', swallow, { capture: true }), 0);
			}
			dragging = false;
			release();
		};

		// ---- wheel / trackpad: small nudge at an end, then spring back
		const onWheel = (e: WheelEvent) => {
			if (!claim(e) || touching || dragging || !e.deltaY) return;
			const dir = e.deltaY < 0 ? 'top' : 'bottom';
			if (dir === 'top' ? !atTop() : !atBottom()) return;
			if (edge !== dir) {
				edge = dir;
				over = 0;
			}
			over += Math.min(Math.abs(e.deltaY), 100) * 0.35;
			apply();
			if (wheelTimer) clearTimeout(wheelTimer);
			wheelTimer = setTimeout(release, WHEEL_IDLE_MS);
		};

		node.addEventListener('touchstart', onTouchStart, { passive: true });
		node.addEventListener('touchmove', onTouchMove, { passive: true });
		node.addEventListener('touchend', onTouchEnd, { passive: true });
		node.addEventListener('touchcancel', onTouchEnd, { passive: true });
		node.addEventListener('pointerdown', onPointerDown);
		node.addEventListener('wheel', onWheel, { passive: true });
		return () => {
			node.removeEventListener('touchstart', onTouchStart);
			node.removeEventListener('touchmove', onTouchMove);
			node.removeEventListener('touchend', onTouchEnd);
			node.removeEventListener('touchcancel', onTouchEnd);
			node.removeEventListener('pointerdown', onPointerDown);
			node.removeEventListener('wheel', onWheel);
			onPointerUp();
			if (wheelTimer) clearTimeout(wheelTimer);
			if (target) {
				target.style.transform = '';
				target.style.transition = '';
			}
		};
	};
}
