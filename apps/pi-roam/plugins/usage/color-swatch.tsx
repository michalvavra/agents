// A provider's colour beside its name, in the calendar's key and the breakdown table.

import type { CSSProperties } from "react";
import styles from "./color-swatch.module.css";

/** A small square of `color` (a CSS value). */
export function ColorSwatch({ color }: { readonly color: string }) {
	// React's style type has no custom properties.
	return <span aria-hidden className={styles.swatch} style={{ "--swatch-color": color } as CSSProperties} />;
}
