import { useRef } from "react";
import type { CreateChannelInput, SendMessageInput } from "@tome/shared";

/** Keep a failed draft's identity until it changes or the host acknowledges it. */
export function useMessageRequest() {
	const pending = useRef<{ draft: string; requestId: string } | null>(null);
	return async <T extends CreateChannelInput | SendMessageInput, R>(
		channel: string | null,
		input: T,
		send: (request: T & { requestId: string }) => Promise<R>,
	) => {
		const draft = JSON.stringify([channel, input]);
		if (pending.current?.draft !== draft) pending.current = { draft, requestId: crypto.randomUUID() };
		const request = pending.current;
		const result = await send({ ...input, requestId: request.requestId });
		if (pending.current === request) pending.current = null;
		return result;
	};
}
