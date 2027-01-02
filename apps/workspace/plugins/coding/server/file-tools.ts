import { inlineImageFormats, playbackType } from "@tome/shared";
import { isRemote, remotePath } from "../../execution/server/remote-workspace.js";
import { readStableFile } from "@tome/kit/files";
import { saveAttachment, sharedFile } from "../../attachments/server/save-attachment.js";
import { basename, extname } from "node:path";
import { defineTool } from "@tome/agent";
import {
	createEditTool,
	createReadTool,
	createFindTool,
	createGrepTool,
	createLsTool,
	type FileToolOptions,
} from "@tome/tools";
import { workspaceWriteTool } from "./write-diff.js";
import { Type } from "typebox";
import type { ExtensionHost } from "../../../src/extensions/host-context.js";
import { assertWithinWorkspace } from "../../../src/security.js";

function guessMimeFromExt(filePath: string): string {
	const ext = extname(filePath).toLowerCase();
	const media = inlineImageFormats[ext] ?? playbackType(ext);
	if (media) return media;
	switch (ext) {
		case ".svg":
			return "image/svg+xml";
		case ".pdf":
			return "application/pdf";
		case ".docx":
			return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
		case ".xlsx":
			return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
		case ".pptx":
			return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
		case ".json":
			return "application/json";
		case ".csv":
			return "text/csv";
		case ".md":
			return "text/markdown";
		case ".html":
			return "text/html";
		case ".txt":
		case ".log":
			return "text/plain";
		default:
			return "application/octet-stream";
	}
}

export function fileTools({ db, resolveToolContext: context }: ExtensionHost) {
	const scope = { dataDir: db.dataDir, workspacesDir: db.workspacesDir };
	const options: FileToolOptions = {
		resolvePath(path, env, ctx) {
			const root = env.cwd;
			if (isRemote(env)) return remotePath(env, path, ctx);
			return assertWithinWorkspace(root, path, db.sensitiveInternalPaths(), scope);
		},
	};
	const readTool = createReadTool(options);
	const writeTool = workspaceWriteTool(db);
	const editTool = createEditTool();
	const findTool = createFindTool(options);
	const grepTool = createGrepTool(options);
	const lsTool = createLsTool(options);

	const sendFileTool = defineTool({
		name: "send_file",
		description:
			'Share a workspace file as a chat card. The user can preview supported files and save a copy. For an installable widget or panel, share self-contained HTML starting with <!-- tome {"id":"my-view","name":"My view","views":["widget","panel"]} -->. Views have window.tome.view, .theme, .state and .save(json). For local data let the user choose a file with <input type="file">, read slices as needed and keep the contents out of saved or shared state. Chat widgets can suggest text with window.tome.offerDraft?.(text) or a download with window.tome.offerDownload?.(name, blob). The user decides.',
		parameters: Type.Object({
			path: Type.String({ description: "Path to the file inside this agent's workspace" }),
			label: Type.Optional(Type.String({ description: "Optional display filename" })),
		}),
		execute: async (args, api) => {
			const { ctx, workspaceDir: root } = await context(api);
			const canonical = assertWithinWorkspace(root, args.path, db.sensitiveInternalPaths(), scope);
			const data = await readStableFile(canonical, 20);
			const filename = args.label?.trim() || basename(canonical);
			const mimeType = guessMimeFromExt(canonical);
			const attachment = await saveAttachment(
				db,
				{ origin: "artifact", channelId: ctx.channelId || null, filename, mimeType },
				data,
			);
			return {
				output: [{ type: "text", text: `Shared file "${attachment.filename}" as a card in this chat.` }],
				details: { attachment: sharedFile(attachment) },
			};
		},
	});

	return [editTool, findTool, grepTool, lsTool, readTool, sendFileTool, writeTool];
}
