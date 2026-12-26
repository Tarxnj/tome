import type { SubmissionStore } from "./submissions.ts";
import type { SqliteDatabase } from "@tome/spine/sqlite";

export type ConversationDatabase = SqliteDatabase & Required<Pick<SqliteDatabase, "readTransaction">>;

export type StoreHost = SubmissionStore & { readonly db: ConversationDatabase };
