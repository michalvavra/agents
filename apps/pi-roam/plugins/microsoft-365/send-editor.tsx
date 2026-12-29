// The full form of a mail to approve: its recipients, subject and text to edit. Nothing goes until every address is one
// and the server would take the answer.

import { Button, Field, Form, Input, Stack, TextArea } from "@earendil-works/elanor-react";
import { checkValue } from "@earendil-works/pi-roam/v1";
import { ErrorLine, type RequestFormProps, useMessages } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { SendAnswer, type SendPreview } from "./contract.ts";
import { isEmailAddress, splitEmailAddresses } from "./email-address.ts";
import { MailRest, MailSender, MailWords } from "./mail-preview.tsx";
import { messages } from "./messages.ts";
import styles from "./send-editor.module.css";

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
export function SendEditor({ answer, canAnswer, decline, failed, input, pending }: SendEditorProps) {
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
