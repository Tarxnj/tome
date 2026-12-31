import { type SetStateAction, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { ContextMention, SendMessageInput } from "@tome/shared";
import { editMentions } from "./mention-ranges";
import type { MessageDraft } from "./conversation-draft";

export type MessagePayload = Pick<SendMessageInput, "content" | "mentions" | "templateRevision" | "templateExtras"> & {
	attachmentIds: string[];
	skillSlug: string | null;
	delivery?: "steer" | "followUp";
};

type Input = Pick<MessageDraft, "text" | "attachments" | "skillSlug" | "templateRevision"> & {
	mentions: ContextMention[];
	uploading: boolean;
	uploadError: string | null;
	literal: boolean;
	delivery: NonNullable<MessageDraft["delivery"]>;
	submission: MessageDraft | "command" | null;
};

function initialInput(draft?: MessageDraft): Input {
	return {
		text: draft?.text ?? "",
		mentions: draft?.mentions ?? [],
		attachments: draft?.attachments ?? [],
		uploading: false,
		skillSlug: draft?.skillSlug ?? null,
		...(draft?.templateRevision && { templateRevision: draft.templateRevision }),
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
			setText(action: SetStateAction<string>) {
				set((input) => {
					const text = typeof action === "function" ? action(input.text) : action;
					return { ...input, text, mentions: editMentions(input.text, text, input.mentions) };
				});
			},
			setAttachments: field("attachments"),
			setUploading: field("uploading"),
			setSkillSlug: field("skillSlug"),
			setTemplateRevision: field("templateRevision"),
			setUploadError: field("uploadError"),
			setLiteral: field("literal"),
			setSubmission: field("submission"),
			setDeliveryMode: field("delivery"),
			update: set,
		};
	}, [set]);
	return { ...fields, ...(saved ?? local) };
}

export function useDraftChange(
	{
		text,
		mentions: references,
		attachments,
		uploading,
		skillSlug,
		templateRevision,
		literal,
		submission,
		delivery: deliveryMode,
	}: Input,
	channelId: string | null,
	onDraftChange: ((draft: MessageDraft | null, sending: boolean) => void) | undefined,
) {
	useLayoutEffect(() => {
		if (!onDraftChange) return;
		if (!channelId && (uploading || submission !== null)) return void onDraftChange(null, false);
		if (submission && submission !== "command" && !text && !attachments.length && !skillSlug)
			return void onDraftChange(submission, true);
		onDraftChange(
			{
				text,
				mentions: references,
				attachments,
				skillSlug,
				...(templateRevision && { templateRevision }),
				delivery: deliveryMode,
				literal: literal && text.startsWith("/"),
			},
			false,
		);
	}, [
		onDraftChange,
		submission,
		channelId,
		uploading,
		text,
		references,
		attachments,
		skillSlug,
		templateRevision,
		deliveryMode,
		literal,
	]);
}
