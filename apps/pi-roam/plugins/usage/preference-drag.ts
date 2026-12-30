// Dragging a row of the model preferences by its grip: where it would land, and the pointer followed from the press to
// the release. Pointer events, so mouse, pen and touch alike; the row's menu does the same without a drag.

import type { PreferenceTier } from "./contract.ts";

/** How far (px) a pointer moves before it drags. */
const DRAG_START_PX = 6;

/** A stretch of the page, from top to bottom. */
type Span = { readonly top: number; readonly bottom: number };

/** A tier as it is drawn, with its rows in their order. */
export type TierSpan = Span & {
	readonly tier: PreferenceTier;
	readonly rows: readonly (Span & { readonly key: string })[];
};

/** Where a dragged row lands: before the row `before` of `tier`, or after its last (`null`). */
export type RowDrop = { readonly tier: PreferenceTier; readonly before: string | null };

/** Where the row `dragged` lands when it is let go at height `y`; `undefined`: where it is. */
export function rowDropAt(tiers: readonly TierSpan[], dragged: string, y: number): RowDrop | undefined {
	const distance = ({ top, bottom }: Span) => Math.max(top - y, y - bottom, 0);
	const [nearest] = tiers.toSorted((a, b) => distance(a) - distance(b));
	if (nearest === undefined) return undefined;
	const others = nearest.rows.filter(({ key }) => key !== dragged);
	const before = others.find(({ top, bottom }) => y < (top + bottom) / 2)?.key ?? null;
	const at = nearest.rows.findIndex(({ key }) => key === dragged);
	if (at >= 0 && (nearest.rows[at + 1]?.key ?? null) === before) return undefined;
	return { tier: nearest.tier, before };
}

/** The tiers drawn in `list`, by the attributes its component gives them. */
export function tierSpansIn(list: HTMLElement): readonly TierSpan[] {
	return [...list.querySelectorAll<HTMLElement>("[data-preference-tier]")].map((section) => ({
		...spanOf(section),
		// The component's own attributes, read back as what it wrote.
		tier: section.dataset.preferenceTier as PreferenceTier,
		rows: [...section.querySelectorAll<HTMLElement>("[data-preference-row]")].map((row) => ({
			...spanOf(row),
			key: row.dataset.preferenceRow as string,
		})),
	}));
}

function spanOf(element: HTMLElement): Span {
	const { top, bottom } = element.getBoundingClientRect();
	return { top, bottom };
}

/** The press a drag begins with. */
type GripPress = {
	readonly pointerId: number;
	readonly clientX: number;
	readonly clientY: number;
	readonly currentTarget: Element;
};

/**
 * Follows the pointer of `press`: `moved` with each height once it has gone far enough to drag, then `ended` with the
 * last one, or with nothing where it was no drag or was given up (Escape, the browser taking the pointer). Answers how
 * to stop, for a list that goes away meanwhile.
 */
export function followRowDrag(
	{ pointerId, clientX, clientY, currentTarget }: GripPress,
	moved: (y: number) => void,
	ended: (y: number | undefined) => void,
): () => void {
	// The release comes here wherever it happens.
	currentTarget.setPointerCapture(pointerId);
	const listening = new AbortController();
	const options = { capture: true, signal: listening.signal };
	let isDragging = false;
	const stop = (y?: number) => {
		listening.abort();
		ended(isDragging ? y : undefined);
	};
	const move = (event: PointerEvent) => {
		if (event.pointerId !== pointerId) return;
		isDragging ||= Math.hypot(event.clientX - clientX, event.clientY - clientY) >= DRAG_START_PX;
		if (isDragging) moved(event.clientY);
	};
	const release = (event: PointerEvent) => {
		if (event.pointerId === pointerId) stop(event.clientY);
	};
	const cancel = (event: PointerEvent) => {
		if (event.pointerId === pointerId) stop();
	};
	const key = (event: KeyboardEvent) => {
		if (event.key !== "Escape") return;
		// It gives up the drag, not the sheet around the list.
		event.preventDefault();
		event.stopPropagation();
		stop();
	};
	window.addEventListener("pointermove", move, options);
	window.addEventListener("pointerup", release, options);
	window.addEventListener("pointercancel", cancel, options);
	window.addEventListener("keydown", key, options);
	return () => listening.abort();
}
