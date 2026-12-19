import type { ToolExecutionApi } from "@tome/agent";
import type { ExecutionEnv } from "@tome/environments";

export function requireEnv(api: ToolExecutionApi): ExecutionEnv {
	if (api.env === undefined) throw new Error("No execution environment is configured");
	return api.env;
}
