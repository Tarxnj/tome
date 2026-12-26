import type { JsonValue } from "@tome/spine/json";
import type { CompactionReason } from "../agents/agent-options.ts";
import type { Entry, EntryRecord } from "./conversation-records.ts";
import type { ToolDiagnostic } from "../tools/tool-execution.ts";

/** Create a typed entry kind. Its guard compares the kind without validating the payload. */
export function defineEntry<Value extends JsonValue = never>(kind: string): Entry<Value> {
	if (typeof kind !== "string" || !kind.length) throw new TypeError("Entry kind must be a non-empty string");
	return {
		kind,
		is(entry: EntryRecord | undefined): entry is EntryRecord<Value> {
			return entry?.kind === kind;
		},
	};
}

/** Built-in kind for user messages. */
export const UserEntry = defineEntry("tome.user");
/** Built-in kind for model replies, including requests to call tools. */
export const AssistantEntry = defineEntry<{ runId: string }>("tome.assistant");
/** Built-in kind for changes to instructions and available tools. */
export const SystemEntry = defineEntry("tome.system");
/** Built-in kind for tool output and its diagnostics. */
export const ToolResultEntry = defineEntry<{ diagnostics: ToolDiagnostic[] }>("tome.tool-result");
/** Marks a reset of the context presented to the model. */
export const ResetEntry = defineEntry("tome.reset");
/** Records a summary and why the context was compacted. */
export const CompactionEntry = defineEntry<{ reason: CompactionReason }>("tome.compaction");
