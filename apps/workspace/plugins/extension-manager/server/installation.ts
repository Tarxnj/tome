import { builtins, builtinName, type Agent, type Builtin } from "@tome/shared";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { appRoot, appVersion } from "../../../src/app-paths.js";
import { installedAt, installPaths } from "../../installation/server/install.js";

const git = promisify(execFile);

async function checkoutRevision(root: string) {
	if (!existsSync(join(root, ".git"))) return null;
	try {
		const { stdout } = await git("git", ["-C", root, "rev-parse", "--verify", "HEAD"], {
			env: { PATH: process.env.PATH },
			timeout: 2000,
			maxBuffer: 1024,
			windowsHide: true,
		});
		return /^[0-9a-f]{40,64}$/.test(stdout.trim()) ? stdout.trim() : null;
	} catch {
		// A source distribution may omit Git or its metadata.
		return null;
	}
}

export async function runningInstallation() {
	const root = resolve(appRoot, "../..");
	const sourceRoot =
		resolve(appRoot) === join(root, "apps/workspace") &&
		existsSync(join(root, "packages/agent/package.json")) &&
		existsSync(join(appRoot, "src/app-paths.ts"))
			? root
			: null;
	return {
		appRoot: resolve(appRoot),
		version: appVersion,
		kind: installedAt(installPaths(), appRoot) ? "managed" : sourceRoot ? "source" : "packaged",
		sourceRoot,
		checkoutRevision: sourceRoot ? await checkoutRevision(sourceRoot) : null,
		plugins: sourceRoot ? join(appRoot, "plugins") : null,
		api: sourceRoot ? join(appRoot, "src/extensions/v1.ts") : null,
	};
}

export function unavailableTools(
	available: string[],
	agent: Agent,
	hidden: ReadonlySet<Builtin>,
	disabled: readonly string[],
) {
	const reasons: Record<string, string> = {};
	const active = new Set(available);
	for (const [name, tools] of Object.entries(builtins)) {
		for (const tool of tools) {
			if (active.has(tool)) continue;
			if (hidden.has(builtinName(name))) reasons[tool] = `Host disabled the ${name} tool group.`;
			else if (!agent.enabledTools.includes(tool)) reasons[tool] = "Unavailable under this profile or project.";
			else if (tool === "preview_app" && disabled.includes("preview")) reasons[tool] = "The preview service is off.";
			else if (tool === "preview_app" && disabled.includes("computer"))
				reasons[tool] = "The computer service is off.";
			else if (tool === "preview_app" && !agent.enabledTools.includes("bash"))
				reasons[tool] = "This profile or project needs Bash for local preview.";
			else if (tool === "load_skill") reasons[tool] = "Requires a discoverable skill.";
			else if (tool === "remote_port") reasons[tool] = "Requires a private SSH project chat and remote commands.";
			else if (tool === "remote_command") reasons[tool] = "Requires a linked machine and permission to use it.";
			else if (tool === "a2a_call_agent") reasons[tool] = "Requires an enabled peer.";
			else if ((tool === "spawn_subagent" || tool === "message_subagent") && !agent.allowSubagents)
				reasons[tool] = "Subagents disabled.";
			else if (tool === "delegate_to_agent" && !agent.allowDelegation) reasons[tool] = "Delegation disabled.";
			else reasons[tool] = "Unavailable in this session.";
		}
	}
	return reasons;
}
