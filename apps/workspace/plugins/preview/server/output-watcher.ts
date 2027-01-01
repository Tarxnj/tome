import type { SettleWrite } from "./preview-saves.js";
import { lstatSync, realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { fileRevision } from "@tome/kit/files";
import type { EventHub } from "../../../src/http/websocket-events.js";

export type OpenPreview = (channelId: string, entry: string) => Promise<string>;
export type PreviewHost = { open: OpenPreview; settleWrite: SettleWrite };
export type PreviewTarget = { events: EventHub; open?: OpenPreview };
export const visualFile = /(?:\.(?:html?|pdf)|(?:^|[\\/])package\.json)$/i;

function inspectOutput(root: string, file: string) {
	try {
		const absolute = resolve(root, file);
		const path = relative(root, absolute);
		const parts = path.split(sep);
		if (
			!path ||
			isAbsolute(path) ||
			parts.some((segment) => segment.startsWith(".")) ||
			realpathSync.native(absolute) !== absolute
		)
			return;
		const info = lstatSync(absolute, { bigint: true });
		if (!info.isFile() || info.nlink !== 1n || !info.size || info.size > 20n * 1024n * 1024n) return;
		return { path: parts.join("/"), revision: fileRevision(info) };
	} catch {
		// A concurrently replaced or removed draft must not fail the creating tool.
	}
	return undefined;
}

export function publishOutput(
	target: PreviewTarget,
	channelId: string,
	root: string,
	file: string,
	attachmentId?: string,
	previous?: string,
) {
	if (!channelId || !visualFile.test(file)) return;
	const current = inspectOutput(root, file);
	if (current && current.revision !== previous)
		target.events.emit({
			type: "preview.updated",
			channelId,
			...current,
			...(attachmentId !== undefined && { attachmentId }),
		});
	return current?.revision;
}

function* commandPaths(command: string, outer = true): Generator<string> {
	let script = false;
	for (const [raw] of command.matchAll(/(?:'[^']*'|"(?:\\.|[^"\\])*"|\\[ \t"']|[^\s"'`<>|;()=])+/g)) {
		const token = raw.replace(
			/'([^']*)'|"((?:\\.|[^"\\])*)"|\\([ \t'"])/g,
			(_match, single: string | undefined, double: string | undefined, escaped: string) =>
				single ?? double?.replace(/\\"/g, '"') ?? escaped,
		);
		if (script) yield* commandPaths(token.replace(/(["']),/g, "$1 "), false);
		else yield token;
		script = outer && /^(?:-[A-Za-z]*[ce]|--command|--eval|\/c)$/.test(token);
	}
}

// Poll only explicit paths. A folder notification cannot identify the chat that wrote a matching basename.
export function followCommand(target: PreviewTarget, channelId: string, root: string, command: string) {
	const revisions = new Map<string, string | undefined>();
	for (const token of commandPaths(command)) {
		const name = token.replace(/^\.\//, "");
		if (
			!visualFile.test(name) ||
			revisions.has(name) ||
			name.startsWith("/") ||
			name.split(/[\\/]/).some((part) => part.startsWith(".") || part === "node_modules")
		)
			continue;
		revisions.set(name, inspectOutput(root, name)?.revision);
		if (revisions.size === 16) break;
	}
	function flush() {
		for (const [file, previous] of revisions) {
			const current = publishOutput(target, channelId, root, file, undefined, previous);
			if (current) revisions.set(file, current);
		}
	}
	const timer = revisions.size ? setInterval(flush, 250).unref() : undefined;
	return () => {
		clearInterval(timer);
		flush();
		revisions.clear();
	};
}
