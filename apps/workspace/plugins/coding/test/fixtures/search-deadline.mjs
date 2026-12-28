import { NodeExecutionEnv } from "@tome/environments";
import { BACKGROUND_CONTEXT, withCancel } from "@tome/spine/context";
import { fileTools } from "../../server/file-tools.ts";

const [root, mode, action] = process.argv.slice(2);
const env = new NodeExecutionEnv({ cwd: root });
if (mode === "remote") Object.defineProperty(env, "id", { value: "ssh:search" });
const host = {
	db: { dataDir: `${root}/data`, workspacesDir: root, sensitiveInternalPaths: () => [] },
	resolveToolContext: async () => ({ workspaceDir: root }),
};
const grep = fileTools(host).find((tool) => tool.name === "grep");
const { context, cancel } = withCancel(BACKGROUND_CONTEXT);
let ticks = 0;
const timer = setInterval(() => ticks++, 20);
const cancellation =
	action === "cancel" ? setTimeout(() => cancel(Error("Search cancelled by the caller")), 50) : undefined;
process.send("ready");
try {
	const result = await grep.execute({ pattern: "(a|aa)+$", path: "sample.txt" }, { env }, context);
	process.send({ text: result.output[0].text, ticks });
} catch (error) {
	process.send({ error: error.message, ticks });
} finally {
	clearInterval(timer);
	clearTimeout(cancellation);
	await env.cleanup();
	process.disconnect();
}
