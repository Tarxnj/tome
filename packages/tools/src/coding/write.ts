import { defineTool } from "@tome/agent";
import { getOrThrow } from "@tome/environments";
import { type Static, Type } from "typebox";
import { requireEnv } from "./require-environment.ts";
import { withFileMutationQueue } from "./file-mutation-queue.ts";
import { displayToolPath, resolveToolPath } from "./tool-paths.ts";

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
			const env = requireEnv(api);
			const absolute = await resolveToolPath(env, path, context);
			return withFileMutationQueue(
				env,
				absolute,
				async () => {
					if (context.abortSignal?.aborted) throw new Error("Operation aborted");
					getOrThrow(await env.writeFile(absolute, content, context));
					if (context.abortSignal?.aborted) throw new Error("Operation aborted");
					return {
						output: [{ type: "text", text: `Successfully wrote to ${path}` }],
						details: { path: displayToolPath(env, absolute) },
					};
				},
				context,
			);
		},
	});
}
