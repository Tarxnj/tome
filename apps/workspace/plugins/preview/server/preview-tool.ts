import { defineTool } from "@tome/agent";
import { Type } from "typebox";
import type { ExtensionHost } from "../../../src/extensions/host-context.js";
import type { OpenPreview } from "./output-watcher.js";

export function previewTool(host: ExtensionHost, open: OpenPreview) {
	return defineTool({
		name: "preview_app",
		description:
			"Open or inspect this chat's live app. Runs the local dev script for package.json or serves an HTML page with its assets. Returns page title and errors.",
		parameters: Type.Object({
			entry: Type.String({
				minLength: 1,
				maxLength: 512,
				description: "Workspace-relative HTML file or package.json",
			}),
		}),
		execute: async ({ entry }, api) => {
			const { ctx } = await host.resolveToolContext(api);
			if (
				ctx.readOnly ||
				ctx.machine ||
				ctx.startedBy !== "user" ||
				(ctx.allowedTools && !ctx.allowedTools.includes("bash"))
			)
				throw new Error("App preview requires a local chat with command access.");
			return { output: [{ type: "text", text: await open(ctx.channelId, entry) }] };
		},
	});
}
