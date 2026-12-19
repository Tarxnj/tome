import type { AppExtension } from "../../../src/extensions/app-registry.js";
import {
	type ApiRequest,
	safeDecodeParam,
	HttpError,
	sendJson,
	readJsonBody,
	parseSchema,
} from "../../../src/http/http-body.js";
import { APPROVAL_DECISIONS, CreateApprovalRuleSchema } from "@tome/shared";
import { Type } from "typebox";
import type { TomeDb } from "../../../src/storage/database.js";
import type { WorkspaceRuntime } from "../../../src/workspace-runtime.js";

function csvCell(value: string | null | undefined): string {
	let text = String(value ?? "");
	if (/^[\s]*[=+\-@]|^[\t\r\n]/.test(text)) {
		text = `'${text}`;
	}
	return `"${text.replace(/"/g, '""')}"`;
}

async function handleApprovalRequest(
	{ req, res, url, method }: ApiRequest,
	liveDb: TomeDb,
	liveRuntime: WorkspaceRuntime,
): Promise<boolean> {
	const path = url.pathname;
	if (method === "GET" && path === "/api/approvals") {
		const status = url.searchParams.get("status") === "pending" ? "pending" : "all";
		const channelId = url.searchParams.get("channelId") || undefined;
		sendJson(
			res,
			200,
			await liveDb.listApprovals({
				...(status !== undefined && { status }),
				...(channelId !== undefined && { channelId }),
			}),
		);
		return true;
	}

	const aprDecideMatch = path.match(/^\/api\/approvals\/([^/]+)\/decide$/);
	if (method === "POST" && aprDecideMatch) {
		const body = parseSchema(Type.Object({ decision: Type.Enum(APPROVAL_DECISIONS) }), await readJsonBody(req));
		sendJson(res, 200, await liveRuntime.decideApproval(safeDecodeParam(aprDecideMatch[1]), body.decision));
		return true;
	}

	if (method === "GET" && path === "/api/approval-rules") {
		sendJson(res, 200, await liveDb.listApprovalRules());
		return true;
	}

	if (method === "POST" && path === "/api/approval-rules") {
		const input = parseSchema(CreateApprovalRuleSchema, await readJsonBody(req));
		sendJson(res, 201, await liveDb.createApprovalRule(input));
		return true;
	}

	const ruleDelMatch = path.match(/^\/api\/approval-rules\/([^/]+)$/);
	if (method === "DELETE" && ruleDelMatch) {
		const ok = await liveDb.deleteApprovalRule(safeDecodeParam(ruleDelMatch[1]));
		if (!ok) throw new HttpError(404, "Approval rule not found.");
		sendJson(res, 200, { ok: true });
		return true;
	}

	if (method === "GET" && path === "/api/audit") {
		const agentId = url.searchParams.get("agentId") || undefined;
		const rawLimit = url.searchParams.get("limit");
		const parsedLimit = rawLimit ? Number(rawLimit) : 200;
		sendJson(
			res,
			200,
			await liveDb.listAuditEvents({ ...(agentId !== undefined && { agentId }), limit: parsedLimit }),
		);
		return true;
	}

	if (method === "GET" && path === "/api/audit/export.csv") {
		const rows = await liveDb.listAuditEvents({ limit: 1000 });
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
	start: ({ db, runtime }) => ({ handle: (request) => handleApprovalRequest(request, db, runtime) }),
};
