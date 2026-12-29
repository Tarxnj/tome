import { createContext, useCallback, useLayoutEffect, useRef, useState } from "react";
import { channelIdFromPath } from "@/lib/workspace-routes";
import type { AppendDraft, useConversationDraft } from "./conversation-draft";

type Append = (body: string) => void;
export const AnswerDraft = createContext<Append | null>(null);

export function useAnswerDraft(
	channelId: string,
	writable: boolean,
	{ appendDraft, input }: ReturnType<typeof useConversationDraft>,
	select: (tab: null) => void,
) {
	const [root, attach] = useState<HTMLDivElement | null>(null);
	const [ready, setReady] = useState(false);
	const target = useRef<HTMLTextAreaElement | null>(null);
	const closePanel = useRef(select);
	useLayoutEffect(() => {
		closePanel.current = select;
	}, [select]);

	// A workspace can replace the input or temporarily disable it. Only observe that slot.
	useLayoutEffect(() => {
		if (!root || !writable) {
			setReady(false);
			return;
		}
		const sync = () => {
			const field = root.querySelector<HTMLTextAreaElement>('[data-slot="message-input"] textarea');
			target.current = field && !field.matches(":disabled") && !field.readOnly ? field : null;
			setReady(!!target.current && !!appendDraft.current);
		};
		sync();
		const observer = new MutationObserver(sync);
		observer.observe(root, { subtree: true, childList: true, attributeFilter: ["disabled", "readonly"] });
		return () => {
			observer.disconnect();
			target.current = null;
		};
	}, [root, writable, appendDraft]);

	const add = useCallback(
		(body: Parameters<AppendDraft>[0]) => {
			const field = target.current;
			if (
				(typeof body === "string" && !body.trim()) ||
				!appendDraft.current ||
				channelIdFromPath(window.location.pathname) !== channelId
			)
				return;
			if (!field?.isConnected || field.matches(":disabled") || field.readOnly) return;
			if (window.innerWidth < 768) closePanel.current(null);
			appendDraft.current(body);
			input.update((draft) => ({ ...draft, literal: true }));
		},
		[channelId, input, appendDraft],
	);
	return { attach, add: ready && writable ? add : null };
}
