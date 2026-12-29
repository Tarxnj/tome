import { defineTool, type ToolExecutionApi } from "@tome/agent";
import { Type } from "typebox";
import type { ToolComputer } from "../../../src/workers/session-services.js";

export function browserTools(
	computer: ToolComputer,
	context: (api: ToolExecutionApi) => Promise<{ ctx: { agentId: string; channelId: string }; workspaceDir: string }>,
) {
	const computerNavigateTool = defineTool({
		name: "computer_navigate",
		description: "Open a public URL in this agent's live browser.",
		parameters: Type.Object({
			url: Type.String({ description: "Public http:// or https:// URL to open" }),
		}),
		execute: async (args, api) => {
			const { ctx, workspaceDir } = await context(api);
			const result = await computer.navigate(ctx.agentId, workspaceDir, args.url, {
				channelId: ctx.channelId,
				signal: api.signal,
			});
			return {
				output: [{ type: "text", text: `Opened ${result.url} — "${result.title}"` }],
				details: result,
			};
		},
	});

	const computerReadTool = defineTool({
		name: "computer_read",
		description: "Read the visible text content of the current page in this agent's browser.",
		parameters: Type.Object({}),
		execute: async (_args, api) => {
			const { ctx, workspaceDir } = await context(api);
			const page = await computer.readPage(ctx.agentId, workspaceDir, {
				channelId: ctx.channelId,
				signal: api.signal,
			});
			return {
				output: [{ type: "text", text: `URL: ${page.url}\nTitle: ${page.title}\n\n${page.text}` }],
				details: { url: page.url, title: page.title },
			};
		},
	});

	const computerSnapshotTool = defineTool({
		name: "computer_snapshot",
		description:
			"List up to 80 visible buttons, links, inputs and headings with viewport coordinates. Scroll to inspect more.",
		parameters: Type.Object({}),
		execute: async (_args, api) => {
			const { ctx, workspaceDir } = await context(api);
			const snap = await computer.snapshotPage(ctx.agentId, workspaceDir, {
				channelId: ctx.channelId,
				signal: api.signal,
			});
			return { output: [{ type: "text", text: snap }] };
		},
	});

	const computerScreenshotTool = defineTool({
		name: "computer_screenshot",
		description: "Capture a screenshot of the current browser viewport so you can inspect it visually.",
		parameters: Type.Object({}),
		execute: async (_args, api) => {
			const { ctx, workspaceDir } = await context(api);
			const data = await computer.captureScreenshotBase64(ctx.agentId, workspaceDir, { signal: api.signal });
			return {
				output: [
					{ type: "text", text: "Captured current browser viewport." },
					{ type: "image", data, mimeType: "image/jpeg" },
				],
			};
		},
	});

	const computerClickTool = defineTool({
		name: "computer_click",
		description: "Click an element on the current browser page by CSS selector or (x, y) coordinates.",
		parameters: Type.Object({
			selector: Type.Optional(Type.String({ description: "CSS selector to click" })),
			x: Type.Optional(Type.Number({ description: "X pixel coordinate (0-1280)" })),
			y: Type.Optional(Type.Number({ description: "Y pixel coordinate (0-800)" })),
		}),
		execute: async (args, api) => {
			const { ctx, workspaceDir } = await context(api);
			const summary = await computer.click(ctx.agentId, workspaceDir, args, {
				channelId: ctx.channelId,
				signal: api.signal,
			});
			return { output: [{ type: "text", text: summary }] };
		},
	});

	const computerTypeTool = defineTool({
		name: "computer_type",
		description: "Type text into the focused element or a specific CSS selector in the browser.",
		parameters: Type.Object({
			text: Type.String({ description: "Text to type" }),
			selector: Type.Optional(Type.String({ description: "Optional CSS selector to focus before typing" })),
			submit: Type.Optional(Type.Boolean({ description: "Press Enter after typing" })),
		}),
		execute: async (args, api) => {
			const { ctx, workspaceDir } = await context(api);
			const summary = await computer.typeText(ctx.agentId, workspaceDir, args, {
				channelId: ctx.channelId,
				signal: api.signal,
			});
			return { output: [{ type: "text", text: summary }] };
		},
	});

	const computerKeyTool = defineTool({
		name: "computer_key",
		description: "Press a keyboard key (e.g. Enter, Tab, Escape, ArrowDown) in the browser.",
		parameters: Type.Object({
			key: Type.String({ description: "Keyboard key name" }),
		}),
		execute: async (args, api) => {
			const { ctx, workspaceDir } = await context(api);
			const summary = await computer.pressKey(ctx.agentId, workspaceDir, args.key, {
				channelId: ctx.channelId,
				signal: api.signal,
			});
			return { output: [{ type: "text", text: summary }] };
		},
	});

	const computerScrollTool = defineTool({
		name: "computer_scroll",
		description: "Scroll the browser viewport by pixel deltas.",
		parameters: Type.Object({
			deltaX: Type.Optional(Type.Number({ description: "Horizontal scroll pixels (default 0)" })),
			deltaY: Type.Number({ description: "Vertical scroll pixels (positive scrolls down)" }),
		}),
		execute: async (args, api) => {
			const { ctx, workspaceDir } = await context(api);
			const summary = await computer.scroll(ctx.agentId, workspaceDir, args.deltaX ?? 0, args.deltaY, {
				channelId: ctx.channelId,
				signal: api.signal,
			});
			return { output: [{ type: "text", text: summary }] };
		},
	});

	return [
		computerClickTool,
		computerKeyTool,
		computerNavigateTool,
		computerReadTool,
		computerScreenshotTool,
		computerScrollTool,
		computerSnapshotTool,
		computerTypeTool,
	];
}
