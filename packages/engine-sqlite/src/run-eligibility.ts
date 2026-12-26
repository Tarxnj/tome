import { selectWorkflowVersion, type ActivityMap, type WorkflowDefinition } from "@tome/core/engine";
import type { SqliteValue } from "@tome/spine/sqlite";

import type { SqliteEngineOptions } from "./engine-api.ts";

export function workerPartition(option: SqliteEngineOptions["workerPartition"]) {
	if (!option) return undefined;
	const { field, value } = option;
	if (value !== null && (!Number.isSafeInteger(value) || value <= 0))
		throw new RangeError("Invalid worker partition value");
	return { column: inputIdColumn(field), value };
}
export function inputIdColumn(field: string) {
	if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(field)) throw new TypeError("Invalid worker partition field");
	const key = `json_extract(r.input_json, '$.${field}')`;
	return `CASE WHEN json_type(r.input_json, '$.${field}') = 'integer' AND ${key} BETWEEN 1 AND ${Number.MAX_SAFE_INTEGER} THEN ${key} END`;
}

type WorkflowVersions = ReadonlyMap<string, ReadonlyMap<number, WorkflowDefinition>>;
type SqlClause = { readonly sql: string; readonly params: readonly SqliteValue[] };

export function claimableWorkflows(workflows: WorkflowVersions, missingCodePolicy: "fail" | "wait"): SqlClause {
	if (workflows.size === 0) return { sql: "0", params: [] };
	const parts: string[] = [];
	const params: SqliteValue[] = [];
	for (const [name, versions] of workflows) {
		if (missingCodePolicy === "wait") {
			const versionList = [...versions.keys()];
			const latest = selectWorkflowVersion(versions);
			if (versionList.length > 0) {
				parts.push(`(r.workflow = ? AND r.version IN (${versionList.map(() => "?").join(", ")}))`);
				params.push(name, ...versionList);
			}
			if (latest?.migrate !== undefined) {
				parts.push("(r.workflow = ? AND r.version < ?)");
				params.push(name, latest.version ?? 1);
			}
		} else {
			let maxVersion = 0;
			for (const v of versions.keys()) {
				if (v > maxVersion) maxVersion = v;
			}
			parts.push("(r.workflow = ? AND r.version <= ?)");
			params.push(name, maxVersion);
		}
	}
	return { sql: parts.length > 0 ? `(${parts.join(" OR ")})` : "0", params };
}

export function claimableSuspensions(
	workflows: WorkflowVersions,
	activities: ActivityMap,
	claimable: SqlClause,
): SqlClause {
	const parts: string[] = [];
	const params: SqliteValue[] = [];
	for (const [name, versions] of workflows) {
		const latest = selectWorkflowVersion(versions);
		if (!latest?.migrate) continue;
		const latestVersion = latest.version ?? 1;
		const lowerRegistered = [...versions.keys()].filter((v) => v < latestVersion);
		if (lowerRegistered.length === 0) {
			parts.push("(r.workflow = ? AND r.version < ?)");
			params.push(name, latestVersion);
		} else {
			parts.push(
				`(r.workflow = ? AND r.version < ? AND r.version NOT IN (${lowerRegistered.map(() => "?").join(", ")}))`,
			);
			params.push(name, latestVersion, ...lowerRegistered);
		}
	}
	const names = Object.keys(activities);
	if (names.length > 0) {
		parts.push(`(${claimable.sql} AND r.waiting_activities_json IS NOT NULL AND EXISTS (
			SELECT 1 FROM json_each(r.waiting_activities_json) WHERE value IN (SELECT value FROM json_each(?))
		))`);
		params.push(...claimable.params, JSON.stringify(names));
	}
	if (parts.length === 0) return { sql: "0", params: [] };
	return { sql: `r.status = 'suspended' AND (${parts.join(" OR ")})`, params };
}
