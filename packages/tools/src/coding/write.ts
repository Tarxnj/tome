import { defineTool } from "@tome/agent";
import { getOrThrow } from "@tome/environments";
import { type Static, Type } from "typebox";
import { requireEnv } from "./require-environment.ts";
import { withFileMutationQueue } from "./file-mutation-queue.ts";
import { displayToolPath } from "./tool-paths.ts";

const parameters = Type.Object({
	path: Type.String({ description: "Destination file, relative to the workspace or absolute." }),
	content: Type.String({ description: "Complete new contents." }),
});
export type WriteToolInput = Static<typeof parameters>;

export function createWriteTool() {
	return defineTool({
		name: "write",
		subject: ({ path }) => ({ path }),
		description:
			"Save the entire file, replacing any previous contents. Missing parent folders are created automatically. Use edit for small changes.",
		parameters,
		async execute({ path, content }, api, context) {
			if (!content.isWellFormed()) throw new Error(`Expected valid Unicode text for ${path}.`);
			const env = requireEnv(api);
			return withFileMutationQueue(
				env,
				path,
				async (absolute) => {
					const displayPath = await displayToolPath(env, absolute, context);
					if (context.abortSignal?.aborted) throw new Error("Operation aborted");
					getOrThrow(await env.writeFile(absolute, content, context));
					return {
						output: [{ type: "text", text: `Successfully wrote to ${path}` }],
						details: { path: displayPath },
					};
				},
				context,
			);
		},
	});
}
