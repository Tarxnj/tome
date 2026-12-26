import { checkLabel } from "@tome/shared";
import { type BashPrepare, createBashTool, createPowerShellTool } from "@tome/tools";
import { findOnPath } from "../../../src/executables.js";
import type { ExtensionHost } from "../../../src/extensions/host-context.js";
import { scrubbedChildEnv } from "../../../src/security.js";
import { isRemote } from "../../execution/server/remote-workspace.js";
import { startCheck } from "../../git/server/revision.js";
import { followCommand } from "../../preview/server/output-watcher.js";

const prepare: BashPrepare = (execution, api) => {
	if (isRemote(api.env)) return;
	execution.env = scrubbedChildEnv(execution.env);
	execution.inheritEnv = false;
};

export function shellTools({ preview, db, resolveToolContext: context, git = true }: ExtensionHost) {
	const program = findOnPath(process.platform === "win32" ? ["pwsh.exe", "powershell.exe"] : ["pwsh"]);
	const shells = [
		createBashTool({ prepare }),
		...(program ? [createPowerShellTool({ prepare, programs: [program] })] : []),
	];
	return shells.map((shell): typeof shell => ({
		...shell,
		async execute(args, api, execution) {
			if (isRemote(api.env)) {
				if (shell.name === "powershell") throw new Error("PowerShell is available on this computer only.");
				return shell.execute(args, api, execution);
			}
			const label = git && !db.isolateWorkspaces ? checkLabel(args.command) : undefined;
			const follow = preview && /(?:[.](?:html?|pdf)|package\.json)\b/i.test(args.command);
			if (!label && !follow) return shell.execute(args, api, execution);
			const { workspaceDir, ctx, agent } = await context(api);
			const done = follow ? followCommand(preview, ctx.channelId, workspaceDir, args.command) : undefined;
			const report = () => console.warn("Could not record the project check.");
			const finish =
				label && agent?.projectMachine === "" ? await startCheck(db, workspaceDir, label).catch(report) : undefined;
			let exit: number | null = null;
			try {
				const result = await shell.execute(args, api, execution);
				const output = "structuredOutput" in result ? result.structuredOutput : null;
				if (output && typeof output === "object" && "exitCode" in output && typeof output.exitCode === "number")
					exit = output.exitCode;
				return result;
			} finally {
				done?.();
				if (finish) await finish(exit).catch(report);
			}
		},
	}));
}
