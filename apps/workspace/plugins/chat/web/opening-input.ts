import { type SetStateAction, useMemo, useState, useSyncExternalStore } from "react";
import type { MessageDraft } from "./conversation-draft";

type Input = Pick<MessageDraft, "text" | "attachments" | "skillSlug"> & {
	uploading: boolean;
	uploadError: string | null;
	literal: boolean;
	delivery: NonNullable<MessageDraft["delivery"]>;
	submission: MessageDraft | "command" | null;
};

function initialInput(draft?: MessageDraft): Input {
	return {
		text: draft?.text ?? "",
		attachments: draft?.attachments ?? [],
		uploading: false,
		skillSlug: draft?.skillSlug ?? null,
		uploadError: null,
		literal: draft?.literal ?? false,
		delivery: draft?.delivery ?? "steer",
		submission: null,
	};
}

// A send can finish while another profile or conversation owns the visible input.
export function openingInput(draft?: MessageDraft) {
	let input = initialInput(draft);
	const changes = new EventTarget();
	return {
		read: () => input,
		update(change: (prev: Input) => Input) {
			input = change(input);
			changes.dispatchEvent(new Event("change"));
		},
		subscribe(notify: () => void) {
			changes.addEventListener("change", notify);
			return () => changes.removeEventListener("change", notify);
		},
	};
}

function noChanges() {
	return () => {};
}

export function useMessageFields(draft?: MessageDraft, opening?: ReturnType<typeof openingInput>) {
	const [local, setLocal] = useState(() => initialInput(draft));
	const saved = useSyncExternalStore(opening?.subscribe ?? noChanges, () => opening?.read());
	const set = opening?.update ?? setLocal;
	const fields = useMemo(() => {
		function field<K extends keyof Input>(key: K) {
			return (action: SetStateAction<Input[K]>) => {
				set((input) => ({ ...input, [key]: typeof action === "function" ? action(input[key]) : action }));
			};
		}
		return {
			setText: field("text"),
			setAttachments: field("attachments"),
			setUploading: field("uploading"),
			setSkillSlug: field("skillSlug"),
			setUploadError: field("uploadError"),
			setLiteral: field("literal"),
			setSubmission: field("submission"),
			setDeliveryMode: field("delivery"),
			update: set,
		};
	}, [set]);
	return { ...fields, ...(saved ?? local) };
}
