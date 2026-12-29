// What of the sessions couldn't be read, beside the figures that could.

import { Notice } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { StatProblem } from "./contract.ts";
import { messages, type UsageTexts } from "./messages.ts";
import styles from "./session-problem.module.css";

/** A notice of `problem`, with the technical reason one press away. */
export function SessionProblem({ problem }: { readonly problem: StatProblem }) {
	const { t } = useMessages(messages);
	const { what, detail } = problem;
	return (
		<Notice.Root data-usage-problem={what} live={false} semantic={what === "all" ? "negative" : "warning"}>
			<Notice.Icon />
			<Notice.Trigger>{problemTitle(problem, t)}</Notice.Trigger>
			<Notice.Detail>
				<span className={styles.detail}>{t("problemHelp")}</span>
				<code className={styles.detail}>{detail}</code>
			</Notice.Detail>
		</Notice.Root>
	);
}

function problemTitle({ what, count }: StatProblem, t: UsageTexts): string {
	switch (what) {
		case "all":
			return t("problemAll");
		case "some":
			return t("problemSome", count);
		case "folders":
			return t("problemFolders");
	}
}
