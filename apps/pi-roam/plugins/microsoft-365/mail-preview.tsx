// A mail to approve as a person reads it, and its parts that the editor shows beside its fields: who it is from, its
// words, and what can't be edited here.

import { ButtonLink, Notice, Stack, Text } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { SendAnswer, SendPreview } from "./contract.ts";
import styles from "./mail-preview.module.css";
import { messages } from "./messages.ts";

type MailPartProps = { readonly input: SendPreview };

/** The mail to read: `shown` is the draft, or what the person sent. */
export function MailPreview({ input, shown }: MailPartProps & { readonly shown: SendPreview | SendAnswer }) {
	const { t } = useMessages(messages);
	return (
		<Stack align="stretch" gap="small">
			<MailSender input={input} />
			<dl className={styles.facts}>
				<MailFact label={t("sendTo")} value={shown.to.join(", ")} />
				<MailFact label={t("sendCc")} value={shown.cc.join(", ")} />
				<MailFact label={t("sendBcc")} value={shown.bcc.join(", ")} />
				<MailFact label={t("sendSubject")} value={shown.subject || t("sendNoSubject")} />
			</dl>
			<MailWords text={shown.text} />
			<MailRest input={input} />
		</Stack>
	);
}

/** Who the mail is from, and where replies go when that is elsewhere. */
export function MailSender({ input }: MailPartProps) {
	const { t } = useMessages(messages);
	return (
		<dl className={styles.facts}>
			<MailFact label={t("sendFrom")} value={input.from} />
			<MailFact label={t("sendReplyTo")} value={input.replyTo.join(", ")} />
		</dl>
	);
}

/** The mail's words above its quote, as text. */
export function MailWords({ text }: { readonly text: string }) {
	return <p className={styles.words}>{text}</p>;
}

/** What is not edited here: the attachments, the quoted mail, and the way to Outlook. */
export function MailRest({ input }: MailPartProps) {
	const { t } = useMessages(messages);
	return (
		<>
			{input.attachments.length > 0 && (
				<dl className={styles.facts}>
					<MailFact
						label={t("sendAttachments")}
						value={input.attachments.map(({ name, size }) => t("sendAttachment", name, size)).join(", ")}
					/>
				</dl>
			)}
			{!input.plain && (
				<Notice.Root live={false} semantic="warning">
					<Notice.Icon />
					<Notice.Title>{t("sendFormatted")}</Notice.Title>
				</Notice.Root>
			)}
			{input.quote !== "" && (
				<details>
					<summary>{t("sendQuote")}</summary>
					<p className={styles.quote}>{input.quote}</p>
					{input.quoteCut && <Text>{t("sendQuoteCut")}</Text>}
				</details>
			)}
			{input.link !== "" && (
				<div>
					<ButtonLink hierarchy="tertiary" href={input.link} rel="noreferrer" target="_blank">
						{t("sendOpen")}
					</ButtonLink>
				</div>
			)}
		</>
	);
}

/** One line of the mail's head; none when it has no value. */
function MailFact({ label, value }: { readonly label: string; readonly value: string }) {
	if (value === "") return null;
	return (
		<div className={styles.fact}>
			<dt>{label}</dt>
			<dd>{value}</dd>
		</div>
	);
}
