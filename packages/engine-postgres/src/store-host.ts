import type { ConversationId } from "@tome/agent";
import type { SubmissionStore } from "./submissions.ts";
import type { PgConversationRow } from "./conversation-records.ts";
import type { PostgresExecutor } from "./database.ts";

export type StoreHost = SubmissionStore & {
	requireConversationTx(tx: PostgresExecutor, id: ConversationId): Promise<PgConversationRow>;
};
