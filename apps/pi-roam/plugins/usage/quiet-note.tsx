// The words a section shows in place of figures, or below them.

import type { ReactNode } from "react";
import styles from "./quiet-note.module.css";

/** A line of secondary text. */
export function QuietNote({ children }: { readonly children: ReactNode }) {
	return <p className={styles.note}>{children}</p>;
}
