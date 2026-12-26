import { StdioMcpTransport } from "@tome/mcp/stdio";
import { killProcessGroup } from "../../../src/process-group.js";
import { scrubbedChildEnv } from "../../../src/security.js";

/** A local app owns its process group and sees only the environment chosen by the workspace. */
export class LocalMcpTransport extends StdioMcpTransport {
	constructor(command: string, args: readonly string[], env: Record<string, string>, cwd?: string) {
		super({
			command,
			...(cwd !== undefined && { cwd }),
			args,
			env: scrubbedChildEnv(env),
			inheritEnv: false,
			stopProcessGroup: killProcessGroup,
			stderrLimitChars: 2000,
			ignoreNonRpcOutput: true,
		});
	}

	override async start() {
		if (this.running) throw new Error("Local MCP process already started.");
		await super.start();
	}
}
