import { AssistantEntry, ToolResultEntry } from "@tome/agent";

export const usageKinds = [AssistantEntry.kind, ToolResultEntry.kind] as const;
export const recordedCalls = `calls AS (
			SELECT conversation_id,seq,timestamp,json_extract(model_json,'$[0]') AS data FROM tome_entries
			WHERE kind=? AND json_valid(model_json)
			UNION ALL
			SELECT e.conversation_id,e.seq,e.timestamp,json_extract(item.value,'$.details.specialist')
			FROM tome_entries e, json_each(
				CASE WHEN json_extract(e.model_json,'$[0].toolName')='codemode'
				THEN json_extract(e.model_json,'$[0].details.calls') ELSE e.model_json END
			) item
			WHERE e.kind=? AND instr(e.model_json,'"specialist"')>0 AND json_valid(e.model_json) AND item.type='object'
				AND coalesce(json_extract(item.value,'$.name'),json_extract(item.value,'$.toolName')) IN ('generate_image','classify')
		)`;
export const usageTotals = `count(*) AS replies,
			total(json_extract(usage,'$.totalTokens')) AS tokens,
			total(json_extract(usage,'$.cost.total')) AS cost,
			sum(CASE WHEN coalesce(json_extract(usage,'$.cost.total'),0)=0 AND json_extract(usage,'$.totalTokens')>0
				AND NOT coalesce(json_extract(usage,'$.cost.totalFromProvider'),0) THEN 1 ELSE 0 END) AS unpriced`;
