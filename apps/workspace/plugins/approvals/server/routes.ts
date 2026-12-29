import { invalidBashScope } from "../command-scope.js";
import { activeWork } from "./active-work.js";
import type { AppExtension } from "../../../src/extensions/app-registry.js";
import { type ApiRequest, safeDecodeParam, HttpError, sendJson, readJsonBody, parseSchema } from "@tome/kit/http";
import { csvCell, APPROVAL_DECISIONS, CreateApprovalRuleSchema } from "@tome/shared";
import { Type } from "typebox";
import type { TomeDb } from "../../../src/storage/database.js";
import type { WorkspaceRuntime } from "../../../src/workspace-runtime.js";

async function handleApprovalRequest(
	{ req, res, url, method }: ApiRequest,
	liveDb: TomeDb,
	liveRuntime: WorkspaceRuntime,
): Promise<boolean> {
	const path = url.pathname;
	if (method === "GET" && path === "/api/approvals") {
		const status = url.searchParams.get("status") === "pending" ? "pending" : "all";
		const channelId = url.searchParams.get("channelId");
		sendJson(res, 200, await liveDb.approvals.list({ status, ...(channelId && { channelId }) }));
		return true;
	}

	const aprDecideMatch = path.match(/^\/api\/approvals\/([^/]+)\/decide$/);
	if (method === "POST" && aprDecideMatch) {
		const body = parseSchema(Type.Object({ decision: Type.Enum(APPROVAL_DECISIONS) }), await readJsonBody(req));
		sendJson(res, 200, await liveRuntime.decideApproval(safeDecodeParam(aprDecideMatch[1]), body.decision));
		return true;
	}

	if (method === "GET" && path === "/api/approval-rules") {
		sendJson(res, 200, await liveDb.approvals.listRules());
		return true;
	}

	if (method === "POST" && path === "/api/approval-rules") {
		const input = parseSchema(CreateApprovalRuleSchema, await readJsonBody(req));
		if (!input.scopePattern) throw new HttpError(400, "Enter a scope pattern.");
		if (invalidBashScope(input.toolName, input.scopePattern))
			throw new HttpError(
				400,
				"This pattern cannot match a Bash scope. Use a saved scope or a program name like echo.",
			);
		sendJson(res, 201, await liveDb.approvals.createRule(input));
		return true;
	}

	const ruleDelMatch = path.match(/^\/api\/approval-rules\/([^/]+)$/);
	if (method === "DELETE" && ruleDelMatch) {
		const ok = await liveDb.approvals.deleteRule(safeDecodeParam(ruleDelMatch[1]));
		if (!ok) throw new HttpError(404, "Approval rule not found.");
		sendJson(res, 200, { ok: true });
		return true;
	}

	if (method === "GET" && path === "/api/activity/tasks") {
		sendJson(res, 200, await activeWork(liveDb, await liveRuntime.taskGraph(), url.searchParams.get("agentId")));
		return true;
	}
	if (method === "GET" && path === "/api/audit") {
		const agentId = url.searchParams.get("agentId") || undefined;
		const rawLimit = url.searchParams.get("limit");
		const parsedLimit = rawLimit ? Number(rawLimit) : 200;
		const { maxAuditRows } = await liveDb.pluginSettings("approvals");
		const limit = Math.min(Number.isFinite(parsedLimit) ? parsedLimit : 200, Number(maxAuditRows));
		sendJson(res, 200, await liveDb.listAuditEvents({ ...(agentId !== undefined && { agentId }), limit }));
		return true;
	}

	if (method === "GET" && path === "/api/audit/export.csv") {
		const { allowAuditExport, maxAuditRows } = await liveDb.pluginSettings("approvals");
		if (allowAuditExport !== true) throw new HttpError(403, "Activity export is disabled.");
		const rows = await liveDb.listAuditEvents({ limit: Number(maxAuditRows) });
		const header = ["Time", "Agent", "Started By", "Action", "Tool", "Subject", "Outcome", "Decision"].join(",");
		const lines = rows.map((r) =>
			[
				csvCell(r.createdAt),
				csvCell(r.agentName ?? "System"),
				csvCell(r.startedBy),
				csvCell(r.action),
				csvCell(r.toolName ?? ""),
				csvCell(r.subject),
				csvCell(r.outcome),
				csvCell(r.decision),
			].join(","),
		);
		res.writeHead(200, {
			"content-type": "text/csv; charset=utf-8",
			"content-disposition": 'attachment; filename="tome-activity.csv"',
			"x-content-type-options": "nosniff",
		});
		res.end([header, ...lines].join("\n"));
		return true;
	}

	return false;
}

export const approvalsApp: AppExtension = {
	name: "approvals",
	managedSettings: {
		allowAuditExport: { type: "boolean", label: "Allow activity export", default: true },
		maxAuditRows: { type: "integer", label: "Maximum activity rows", minimum: 1, maximum: 1000, default: 1000 },
	},
	start: ({ db, runtime }) => ({ handle: (request) => handleApprovalRequest(request, db, runtime) }),
};
