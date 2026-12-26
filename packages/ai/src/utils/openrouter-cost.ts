import { endpointHost, matchesDomain } from "../internal/endpoint-host.ts";
import type { Usage } from "../types.ts";
import { isUsageNumber } from "../internal/usage.ts";

export interface OpenRouterUsageAccounting {
	cost: number | null;
	is_byok: boolean;
	cost_details: {
		upstream_inference_cost: number | null;
		upstream_inference_prompt_cost: number;
		upstream_inference_completions_cost: number;
		server_tool_cost?: number | null;
	} | null;
}

export function isOpenRouterModel(model: { provider: string; baseUrl: string }): boolean {
	return model.provider === "openrouter" || matchesDomain(endpointHost(model.baseUrl), "openrouter.ai");
}
export function applyOpenRouterReportedCost(usage: Usage, reported: unknown): void {
	if (reported === null || reported === undefined)
		throw new TypeError(`Cannot read properties of ${reported} (reading 'cost')`);
	if (!reported || typeof reported !== "object" || !("cost" in reported) || !isUsageNumber(reported.cost)) return;
	if (!("is_byok" in reported)) return;
	let total = reported.cost;
	if (reported.is_byok === true) {
		if (!("cost_details" in reported)) return;
		const details = reported.cost_details;
		if (!details || typeof details !== "object" || !("upstream_inference_cost" in details)) return;
		let upstream = details.upstream_inference_cost;
		if (upstream === null) {
			if (
				!("upstream_inference_prompt_cost" in details) ||
				!isUsageNumber(details.upstream_inference_prompt_cost) ||
				!("upstream_inference_completions_cost" in details) ||
				!isUsageNumber(details.upstream_inference_completions_cost)
			)
				return;
			upstream = details.upstream_inference_prompt_cost + details.upstream_inference_completions_cost;
		}
		if (!isUsageNumber(upstream)) return;
		total += upstream;
	} else if (reported.is_byok !== false) return;
	if (!isUsageNumber(total)) return;
	usage.cost.total = total;
	usage.cost.totalFromProvider = true;
}
