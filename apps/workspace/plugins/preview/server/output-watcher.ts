import { watch, type FSWatcher, lstatSync, realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { createHash } from "node:crypto";
import type { EventHub } from "../../../src/http/websocket-events.js";

export type OpenPreview = (channelId: string, entry: string) => Promise<string>;
export type PreviewTarget = { events: EventHub; open?: OpenPreview };
export const visualFile = /(?:\.(?:html?|pdf)|(?:^|[\\/])package\.json)$/i;
export function outputRevision(file: { ino: bigint; size: bigint; mtimeNs: bigint; ctimeNs: bigint }) {
	return createHash("sha256").update([file.ino, file.size, file.mtimeNs, file.ctimeNs].join(":")).digest("hex");
}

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
		return { path: parts.join("/"), revision: outputRevision(info) };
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

// Native notifications can miss a short command's first or last write.
export function followCommand(target: PreviewTarget, channelId: string, root: string, command: string) {
	const revisions = new Map<string, string | undefined>();
	for (const token of command.split(/[\s"'`<>|;()=]+/)) {
		const name = token.replace(/^\.\//, "");
		if (
			!visualFile.test(name) ||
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
	let watcher: FSWatcher | undefined;
	try {
		watcher = watch(root, { persistent: false }, (_, name) => {
			if (name && revisions.size < 32 && visualFile.test(name) && command.includes(name) && !revisions.has(name))
				revisions.set(name, undefined);
		});
		watcher.on("error", () => watcher?.close());
	} catch {
		// Literal output paths are still checked without a native watcher.
	}
	const timer = setInterval(flush, 250).unref();
	return () => {
		clearInterval(timer);
		watcher?.close();
		flush();
	};
}
