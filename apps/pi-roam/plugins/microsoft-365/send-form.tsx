// The mail an agent wants to send, as it would go: read in the conversation's card, edited in the full form
// (`send-editor.tsx`). What the person sends is their answer; the server sends that and nothing else.

import { Button, Stack } from "@earendil-works/elanor-react";
import { ErrorLine, type RequestFormProps, useMessages } from "@earendil-works/pi-roam/v1/web";
import type { SendAnswer, SendPreview } from "./contract.ts";
import { MailPreview } from "./mail-preview.tsx";
import { messages } from "./messages.ts";
import { SendEditor } from "./send-editor.tsx";
import styles from "./send-form.module.css";

type SendFormProps = RequestFormProps<SendPreview, SendAnswer>;

/** The request's form: a card, the editor, or once it is settled only the mail. */
export function SendForm(props: SendFormProps) {
	const { canAnswer, compact, input, mine, refreshing, status } = props;
	// The full form stays while it is read again, so an edit under way is kept.
	const isOpen = canAnswer || (refreshing && status === "open");
	if (!isOpen) return <MailPreview input={input} shown={mine ?? input} />;
	return compact ? <SendCard {...props} /> : <SendEditor {...props} />;
}

/** In the conversation: the mail as it is, to send, edit or decline. */
function SendCard({ answer, canAnswer, decline, failed, input, openSheet, pending }: SendFormProps) {
	const { t } = useMessages(messages);
	const off = !canAnswer || pending;
	const recipients = input.to.length + input.cc.length + input.bcc.length;
	const send = () => {
		const { draft, account, digest, to, cc, bcc, subject, text } = input;
		void answer({ draft, account, digest, to, cc, bcc, subject, text });
	};
	return (
		<Stack align="stretch" gap="medium">
			<MailPreview input={input} shown={input} />
			<ErrorLine text={failed ? t("sendFailed") : undefined} />
			<div className={styles.actions}>
				<Button disabled={off} hierarchy="tertiary" onClick={() => void decline()}>
					{t("sendDecline")}
				</Button>
				<Button disabled={off} hierarchy="secondary" onClick={openSheet}>
					{t("sendEdit")}
				</Button>
				<Button disabled={off || recipients === 0} hierarchy="primary" onClick={send} pending={pending}>
					{t("sendNow")}
				</Button>
			</div>
		</Stack>
	);
}
