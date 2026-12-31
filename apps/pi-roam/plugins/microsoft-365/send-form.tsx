// The mail an agent wants to send, as it would go: read in the conversation's card, edited in the full form. What the
// person sends is their answer; the server sends that and nothing else. In the full form nothing goes until every address
// is one and the server would take the answer.

import { Button, ButtonLink, Field, Form, Input, Notice, Stack, Text, TextArea } from "@earendil-works/elanor-react";
import { checkValue } from "@earendil-works/pi-roam/v1";
import { ErrorLine, type RequestFormProps, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { SendAnswer, type SendPreview } from "./contract.ts";
import { isEmailAddress, splitEmailAddresses } from "./email-address.ts";
import { messages } from "./messages.ts";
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

type SendEditorProps = Pick<
	RequestFormProps<SendPreview, SendAnswer>,
	"answer" | "canAnswer" | "decline" | "failed" | "input" | "pending"
>;

/** Why an edited mail can't go yet. */
type EditProblem =
	| { readonly kind: "badAddress"; readonly address: string }
	| { readonly kind: "noRecipient" }
	| { readonly kind: "textTooLong" };

/** The mail to edit, and send or decline. */
function SendEditor({ answer, canAnswer, decline, failed, input, pending }: SendEditorProps) {
	const { t } = useMessages(messages);
	const [to, setTo] = useState(input.to.join(", "));
	const [cc, setCc] = useState(input.cc.join(", "));
	const [bcc, setBcc] = useState(input.bcc.join(", "));
	const [subject, setSubject] = useState(input.subject);
	const [text, setText] = useState(input.text);
	const [problem, setProblem] = useState<EditProblem>();
	const off = !canAnswer || pending;
	const send = () => {
		if (off) return;
		const { draft, account, digest } = input;
		const edited: SendAnswer = {
			draft,
			account,
			digest,
			to: splitEmailAddresses(to),
			cc: splitEmailAddresses(cc),
			bcc: splitEmailAddresses(bcc),
			subject,
			text,
		};
		const found = editProblem(edited);
		setProblem(found);
		if (found === undefined) void answer(edited);
	};
	const problemText =
		problem === undefined
			? undefined
			: problem.kind === "badAddress"
				? t("badAddress", problem.address)
				: t(problem.kind);
	const fields = [
		["sendTo", to, setTo],
		["sendCc", cc, setCc],
		["sendBcc", bcc, setBcc],
		["sendSubject", subject, setSubject],
	] as const;
	return (
		<Form onFormSubmit={send}>
			<Stack align="stretch" gap="medium">
				<MailSender input={input} />
				{fields.map(([label, value, change]) => (
					<Field.Root key={label}>
						<Field.Label>{t(label)}</Field.Label>
						<Input disabled={pending} onValueChange={change} value={value} />
					</Field.Root>
				))}
				{input.plain ? (
					<Field.Root>
						<Field.Label>{t("sendText")}</Field.Label>
						<TextArea disabled={pending} onValueChange={setText} rows={12} value={text} />
					</Field.Root>
				) : (
					<MailWords text={input.text} />
				)}
				<MailRest input={input} />
				<ErrorLine text={problemText ?? (failed ? t("sendFailed") : undefined)} />
				<div className={styles.actions}>
					<Button disabled={off} hierarchy="tertiary" onClick={() => void decline()} type="button">
						{t("sendDecline")}
					</Button>
					<Button disabled={off} hierarchy="primary" pending={pending} type="submit">
						{t("sendNow")}
					</Button>
				</div>
			</Stack>
		</Form>
	);
}

/** What keeps `edited` from going (`undefined`: nothing). */
function editProblem(edited: SendAnswer): EditProblem | undefined {
	const recipients = [...edited.to, ...edited.cc, ...edited.bcc];
	const bad = recipients.find((one) => !isEmailAddress(one));
	if (bad !== undefined) return { kind: "badAddress", address: bad };
	if (recipients.length === 0) return { kind: "noRecipient" };
	return checkValue(SendAnswer, edited) === undefined ? undefined : { kind: "textTooLong" };
}

type MailPartProps = { readonly input: SendPreview };

/** The mail to read: `shown` is the draft, or what the person sent. */
function MailPreview({ input, shown }: MailPartProps & { readonly shown: SendPreview | SendAnswer }) {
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
function MailSender({ input }: MailPartProps) {
	const { t } = useMessages(messages);
	return (
		<dl className={styles.facts}>
			<MailFact label={t("sendFrom")} value={input.from} />
			<MailFact label={t("sendReplyTo")} value={input.replyTo.join(", ")} />
		</dl>
	);
}

/** The mail's words above its quote, as text. */
function MailWords({ text }: { readonly text: string }) {
	return <p className={styles.words}>{text}</p>;
}

/** What is not edited here: the attachments, the quoted mail, and the way to Outlook. */
function MailRest({ input }: MailPartProps) {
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
