/** The requested operation requires an idle conversation. */
export class ConversationBusy extends Error {
	readonly conversationId: number;
	constructor(conversationId: number, message = `Conversation ${conversationId} is busy`) {
		super(message);
		this.name = "ConversationBusy";
		this.conversationId = conversationId;
	}
}

/** The request required an active run but the conversation was idle. */
export class ConversationIdle extends Error {
	readonly conversationId: number;
	constructor(conversationId: number, message = `Conversation ${conversationId} is idle`) {
		super(message);
		this.name = "ConversationIdle";
		this.conversationId = conversationId;
	}
}

/** No saved conversation matched the requested ID. */
export class ConversationNotFound extends Error {
	readonly conversationId: number;
	constructor(conversationId: number) {
		super(`Conversation ${conversationId} does not exist`);
		this.name = "ConversationNotFound";
		this.conversationId = conversationId;
	}
}

/** The specified entry cannot be reached from this conversation. */
export class EntryNotVisible extends Error {
	readonly conversationId: number;
	readonly entryId: number;
	constructor(conversationId: number, entryId: number) {
		super(`Entry ${entryId} is not visible from conversation ${conversationId}`);
		this.name = "EntryNotVisible";
		this.conversationId = conversationId;
		this.entryId = entryId;
	}
}

/** An operation was attempted after the runtime closed. */
export class RuntimeClosedError extends Error {
	constructor(message = "Runtime is closed") {
		super(message);
		this.name = "RuntimeClosedError";
	}
}

/** Convert a thrown value to a message for reporting. */
export function errorMessage(error: unknown): string {
	if (error instanceof Error) return error.message;
	if (typeof error === "string") return error;
	try {
		return JSON.stringify(error) ?? String(error);
	} catch {
		return String(error);
	}
}
