// The mail an agent wants to send, as it would go: read in the conversation's card, edited in the full form. What the
// person sends is their answer; the server sends that and nothing else.
import { Button, ButtonLink, Field, Form, Input, Notice, Stack, Text, TextArea } from "@earendil-works/elanor-react";
import { checkValue } from "@earendil-works/pi-roam/v1";
import { ErrorLine, type RequestFormProps, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { SendAnswer, type SendPreview } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./send-form.module.css";

type Props = RequestFormProps<SendPreview, SendAnswer>;

const EMAIL = /^[^@\s/\\<>]+@[^@\s/\\<>]+$/;

export function SendForm(props: Props) {
	const { canAnswer, compact, input, mine, refreshing, status } = props;
	// The full form stays while it is read again, so an edit under way is kept.
	if (canAnswer || (refreshing && status === "open")) return compact ? <Card {...props} /> : <Editor {...props} />;
	return <Mail input={input} shown={mine ?? input} />;
}

/** In the conversation: the mail as it is, to send, edit or decline. */
function Card({ answer, canAnswer, decline, failed, input, openSheet, pending }: Props) {
	const { t } = useMessages(messages);
	const off = !canAnswer || pending;
	const recipients = input.to.length + input.cc.length + input.bcc.length;
	return (
		<Stack align="stretch" gap="medium">
			<Mail input={input} shown={input} />
			<ErrorLine text={failed ? t("sendFailed") : undefined} />
			<div className={styles.actions}>
				<Button disabled={off} hierarchy="tertiary" onClick={() => void decline()}>
					{t("sendDecline")}
				</Button>
				<Button disabled={off} hierarchy="secondary" onClick={openSheet}>
					{t("sendEdit")}
				</Button>
				<Button
					disabled={off || recipients === 0}
					hierarchy="primary"
					onClick={() => void answer(answerOf(input))}
					pending={pending}
				>
					{t("sendNow")}
				</Button>
			</div>
		</Stack>
	);
}

/** The full form: recipients, subject and text to edit. */
function Editor({ answer, canAnswer, decline, failed, input, pending }: Props) {
	const { t } = useMessages(messages);
	const [to, setTo] = useState(input.to.join(", "));
	const [cc, setCc] = useState(input.cc.join(", "));
	const [bcc, setBcc] = useState(input.bcc.join(", "));
	const [subject, setSubject] = useState(input.subject);
	const [text, setText] = useState(input.text);
	const [problem, setProblem] = useState<string>();
	const off = !canAnswer || pending;
	const send = () => {
		if (off) return;
		const lists = { to: addresses(to), cc: addresses(cc), bcc: addresses(bcc) };
		const all = [...lists.to, ...lists.cc, ...lists.bcc];
		const bad = all.find((one) => !EMAIL.test(one));
		const edited: SendAnswer = { ...answerOf(input), ...lists, subject, text };
		const wrong =
			bad !== undefined
				? t("badAddress", bad)
				: all.length === 0
					? t("noRecipient")
					: checkValue(SendAnswer, edited) !== undefined
						? t("textTooLong")
						: undefined;
		setProblem(wrong);
		if (wrong === undefined) void answer(edited);
	};
	return (
		<Form onFormSubmit={send}>
			<Stack align="stretch" gap="medium">
				<From input={input} />
				{(
					[
						["sendTo", to, setTo],
						["sendCc", cc, setCc],
						["sendBcc", bcc, setBcc],
						["sendSubject", subject, setSubject],
					] as const
				).map(([label, value, change]) => (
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
					<p className={styles.text}>{input.text}</p>
				)}
				<Rest input={input} />
				<ErrorLine text={problem ?? (failed ? t("sendFailed") : undefined)} />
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

/** The mail to read: `shown` is the draft, or what the person sent. */
function Mail({ input, shown }: { readonly input: SendPreview; readonly shown: SendPreview | SendAnswer }) {
	const { t } = useMessages(messages);
	return (
		<Stack align="stretch" gap="small">
			<From input={input} />
			<dl className={styles.facts}>
				<Fact label={t("sendTo")} value={shown.to.join(", ")} />
				<Fact label={t("sendCc")} value={shown.cc.join(", ")} />
				<Fact label={t("sendBcc")} value={shown.bcc.join(", ")} />
				<Fact label={t("sendSubject")} value={shown.subject || t("sendNoSubject")} />
			</dl>
			<p className={styles.text}>{shown.text}</p>
			<Rest input={input} />
		</Stack>
	);
}

function From({ input }: { readonly input: SendPreview }) {
	const { t } = useMessages(messages);
	return (
		<dl className={styles.facts}>
			<Fact label={t("sendFrom")} value={input.from} />
			<Fact label={t("sendReplyTo")} value={input.replyTo.join(", ")} />
		</dl>
	);
}

/** What is not edited here: the attachments, the quoted mail, and the way to Outlook. */
function Rest({ input }: { readonly input: SendPreview }) {
	const { t } = useMessages(messages);
	return (
		<>
			{input.attachments.length > 0 && (
				<dl className={styles.facts}>
					<Fact
						label={t("sendAttachments")}
						value={input.attachments.map(({ name, size }) => `${name} (${sizeOf(size)})`).join(", ")}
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

function Fact({ label, value }: { readonly label: string; readonly value: string }) {
	if (value === "") return null;
	return (
		<div className={styles.fact}>
			<dt>{label}</dt>
			<dd>{value}</dd>
		</div>
	);
}

function answerOf({ draft, account, digest, to, cc, bcc, subject, text }: SendPreview): SendAnswer {
	return { draft, account, digest, to, cc, bcc, subject, text };
}

function addresses(text: string): string[] {
	return text
		.split(/[,;\n]/)
		.map((one) => one.trim())
		.filter((one) => one !== "");
}

function sizeOf(bytes: number): string {
	return bytes < 1024 * 1024
		? `${Math.max(1, Math.round(bytes / 1024))} KB`
		: `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
