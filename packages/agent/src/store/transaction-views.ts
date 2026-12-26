import type { ConversationStore, SubmissionStateStore } from "./conversation-store.ts";
import { submissionStateStore } from "./submission-admission.ts";

type Bind = <A extends unknown[], R>(method: (...args: A) => Promise<R>) => (...args: A) => Promise<R>;

// A nested callback ends before the transaction lending it a connection or a draft.
export async function withBorrowedMethods<T>(callback: (bind: Bind) => Promise<T>): Promise<T> {
	let active = true;
	const bind: Bind =
		(method) =>
		async (...args) => {
			if (!active) throw new Error("Conversation transaction view is no longer active");
			return method(...args);
		};
	try {
		return await callback(bind);
	} finally {
		active = false;
	}
}

export function updateSubmissionState(store: ConversationStore, update: (view: SubmissionStateStore) => Promise<void>) {
	const view = submissionStateStore(store);
	return withBorrowedMethods((bind) => {
		const state = {
			getState: bind(view.getState),
			putState: bind(view.putState),
			updateState: bind(view.updateState),
		};
		return update(state);
	});
}
