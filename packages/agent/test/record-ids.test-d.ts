import { conversationId, entryId, idFromNumber, submissionId, type ConversationId } from "../src/index.ts";

declare function useConversation(id: ConversationId): void;
const id = conversationId(4);
useConversation(id);
useConversation(idFromNumber<ConversationId>(3));
// @ts-expect-error A submission id does not identify a conversation.
useConversation(submissionId(4));
// @ts-expect-error An entry id does not identify a conversation.
useConversation(entryId(4));
// @ts-expect-error Validating a number cannot guarantee a specific literal or unrelated properties.
const impossible: ConversationId & { readonly owner: "alice" } = idFromNumber<
	ConversationId & { readonly owner: "alice" }
>(4);
void impossible;
