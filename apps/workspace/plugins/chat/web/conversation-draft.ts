import { shiftMentions } from "./mention-ranges";
import { ContextMentionsSchema, type ContextMention } from "@tome/shared";
import { openingInput } from "./opening-input";
import type { PendingMessage } from "./use-message-request";
import type { QueuedInput } from "./message-queue";
import { draftKey, tabStorage } from "@/lib/device-preferences";
import { AttachmentSummarySchema, type ChannelDetail, trySchema } from "@tome/shared";
import { useQueryClient } from "@tanstack/react-query";
import { createRef, type RefObject, useLayoutEffect, useState } from "react";
import { Type, type Static } from "typebox";

const Draft = Type.Object({
	text: Type.String(),
	mentions: Type.Optional(Type.Array(ContextMentionsSchema.items)),
	attachments: Type.Array(AttachmentSummarySchema),
	skillSlug: Type.Union([Type.String(), Type.Null()]),
	templateRevision: Type.Optional(Type.String({ pattern: "^[0-9a-f]{64}$" })),
	delivery: Type.Optional(Type.Enum(["steer", "followUp"])),
	literal: Type.Optional(Type.Boolean()),
});
export type MessageDraft = Omit<Static<typeof Draft>, "templateRevision"> & { templateRevision?: string | undefined };
export type AppendDraft = (body: string | ContextMention, queued?: QueuedInput) => void;
const Saved = Type.Object({
	input: Draft,
	retry: Type.Union([Type.Null(), Type.Object({ draft: Type.String(), requestId: Type.String() })]),
});

function readDraft(id: string) {
	try {
		const saved = tabStorage.read(draftKey(id));
		return saved ? trySchema(Saved, JSON.parse(saved)).data : undefined;
	} catch {
		return undefined;
	}
}

function appendText(text: string, body: string, edit: boolean) {
	if (!body || (edit && text === body)) return text;
	if (!text) return body;
	return text + (text.endsWith("\n\n") ? "" : text.endsWith("\n") ? "\n" : "\n\n") + body;
}

export function appendInput(
	first: Pick<MessageDraft, "text" | "mentions">,
	second: Pick<MessageDraft, "text" | "mentions">,
	edit: boolean,
) {
	const text = appendText(first.text, second.text, edit);
	const mentions =
		text === first.text
			? (first.mentions ?? second.mentions ?? [])
			: [...(first.mentions ?? []), ...shiftMentions(second.mentions ?? [], text.length - second.text.length)];
	return { text, mentions };
}

export function includeFiles(files: MessageDraft["attachments"], incoming: MessageDraft["attachments"]) {
	return [...files, ...incoming.filter((file) => !files.some((current) => current.id === file.id))];
}

export function restoreDraft(outgoing: MessageDraft, current: MessageDraft) {
	return {
		...appendInput(outgoing, current, true),
		attachments: includeFiles(outgoing.attachments, current.attachments),
		skillSlug: current.skillSlug ?? outgoing.skillSlug,
		...((current.skillSlug ? current.templateRevision : outgoing.templateRevision) && {
			templateRevision: current.skillSlug ? current.templateRevision : outgoing.templateRevision,
		}),
		delivery: outgoing.delivery ?? "steer",
		literal: (outgoing.text ? outgoing.literal : current.literal) ?? false,
	};
}

type Editor = {
	input: ReturnType<typeof openingInput>;
	retry: RefObject<PendingMessage>;
	appendDraft: RefObject<AppendDraft | null>;
	stopSaving?: () => void;
};

const editors = new Map<string, Editor>();

function createEditor(id: string): Editor {
	const saved = readDraft(id);
	return {
		input: openingInput(saved?.input),
		retry: { current: saved?.retry ?? null },
		appendDraft: createRef<AppendDraft>(),
	};
}

// A socket receipt may precede the POST response. Stop showing or saving that draft when it arrives.
export function sendingDraft(editor: Editor, waiting: ChannelDetail["messageQueue"]) {
	const { submission } = editor.input.read();
	if (!submission || submission === "command") return null;
	const request = editor.retry.current;
	if (request && waiting?.some((row) => row.requestId === request.requestId)) return null;
	return submission;
}

function saveDraft(id: string, editor: Editor, detail: ChannelDetail | undefined) {
	const { text, mentions, attachments, skillSlug, templateRevision, literal, delivery } = editor.input.read();
	const current = {
		text,
		mentions,
		attachments,
		skillSlug,
		...(templateRevision && { templateRevision }),
		literal: literal && text.startsWith("/"),
		delivery,
	};
	const retry = editor.retry.current;
	const submission = sendingDraft(editor, detail?.messageQueue);
	const input = submission ? restoreDraft(submission, current) : current;
	if (!detail || !(input.text || input.attachments.length || input.skillSlug))
		return tabStorage.write(draftKey(id), null);
	tabStorage.write(draftKey(id), JSON.stringify({ input, retry }));
}

// A pending upload or send can finish while the user is in another conversation.
export function useConversationDraft(id: string, detail: ChannelDetail | undefined) {
	const loaded = !!detail;
	const queue = detail?.messageQueue;
	const cache = useQueryClient();
	const [editor] = useState(() => editors.get(id) ?? createEditor(id));
	const [initial] = useState(() => editor.input.read());
	// The host can publish the accepted message before the POST returns. Release
	// only its matching send so a late receipt cannot block or overwrite the next one.
	useLayoutEffect(() => {
		const request = editor.retry.current;
		const { submission } = editor.input.read();
		if (!request || !submission || submission === "command") return;
		if (!queue?.some((row) => row.channelId === id && row.requestId === request.requestId)) return;
		editor.retry.current = null;
		editor.input.update((draft) => ({ ...draft, submission: null }));
	}, [editor, id, queue]);
	useLayoutEffect(() => {
		if (!loaded) return;
		editor.stopSaving?.();
		editors.set(id, editor);
		tabStorage.write(draftKey(id), null);
		const save = () => saveDraft(id, editor, cache.getQueryData(["channel", id]));
		const pending = () => {
			const { submission, uploading } = editor.input.read();
			return !!submission || uploading;
		};
		window.addEventListener("pagehide", save);
		return () => {
			window.removeEventListener("pagehide", save);
			save();
			if (!pending()) {
				editors.delete(id);
				return;
			}
			editor.stopSaving = editor.input.subscribe(() => {
				save();
				if (pending()) return;
				editor.stopSaving?.();
				editors.delete(id);
			});
		};
	}, [cache, editor, id, loaded]);

	function withdrawn(message: QueuedInput, edit: boolean) {
		const detail = cache.getQueryData<ChannelDetail>(["channel", id]);
		if (!detail) return;
		const active = editors.get(id);
		const target = active ?? createEditor(id);
		const { input, retry, appendDraft } = target;
		const matches = retry.current !== null && retry.current.requestId === message.requestId;
		if (matches) retry.current = null;
		if (edit) {
			if (appendDraft.current) appendDraft.current(message.content, message);
			else
				input.update((draft) => ({
					...draft,
					...appendInput(
						draft,
						{ text: message.content, ...(message.mentions && { mentions: message.mentions }) },
						true,
					),
					attachments: includeFiles(draft.attachments, message.attachments ?? []),
					skillSlug: message.skillSlug ?? draft.skillSlug,
					templateRevision: message.skillSlug ? message.templateRevision : draft.templateRevision,
					delivery: message.delivery,
					literal: true,
				}));
		}
		if (matches && input.read().submission !== "command") input.update((draft) => ({ ...draft, submission: null }));
		if (!active) saveDraft(id, target, detail);
	}
	return { initial, input: editor.input, retry: editor.retry, appendDraft: editor.appendDraft, withdrawn };
}
