import { useRef, type RefObject } from "react";
import type { CreateChannelInput, SendMessageInput } from "@tome/shared";

/** Keep a failed draft's identity until it changes or the host acknowledges it. */
export type PendingMessage = { draft: string; requestId: string } | null;

export function useMessageRequest(saved?: RefObject<PendingMessage>) {
	const local = useRef<PendingMessage>(null);
	const pending = saved ?? local;
	const send = async <T extends CreateChannelInput | SendMessageInput | { atEntryId: number | undefined }, R>(
		channel: string | null,
		input: T,
		post: (request: T & { requestId: string }) => Promise<R>,
	) => {
		const draft = JSON.stringify([channel, input]);
		if (pending.current?.draft !== draft) pending.current = { draft, requestId: crypto.randomUUID() };
		const request = pending.current;
		const result = await post({ ...input, requestId: request.requestId });
		if (pending.current === request) pending.current = null;
		return result;
	};
	const forget = (requestId: string | undefined) => {
		if (pending.current?.requestId === requestId) pending.current = null;
	};
	return { send, forget };
}
