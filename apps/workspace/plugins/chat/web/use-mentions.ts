import { useQuery } from "@tanstack/react-query";
import type { ModelCatalogue, WorkspaceFileEntry } from "@tome/shared";
import type { useWorkspaceScope } from "../../agents/web/workspace-scope";
import { useState } from "react";
import { api } from "@/lib/workspace-api";
import { fileMentions, maxFileMentions, mentionByteLimit, mentionPath } from "../../coding/file-mentions";

export type MentionName = {
	readonly kind: "Profile" | "Person" | "Subagent" | "Chat" | "Project" | "Model" | "App" | "Tool";
	readonly name: string;
};
export type Mention = MentionName | WorkspaceFileEntry;

interface Sources {
	scope: ReturnType<typeof useWorkspaceScope>;
	catalogue: ModelCatalogue;
	listFiles: boolean;
	listProjects: boolean;
	names?: (() => MentionName[]) | undefined;
}

function suggestions(sources: Sources, agentId: string, channelId: string, query: string) {
	const term = query.toLowerCase();
	const { scope, catalogue, names } = sources;
	const prefix: MentionName[] = [];
	const other: MentionName[] = [];
	const limit = term ? 12 : 4;
	const listed = new Set<string>();
	function add(kind: MentionName["kind"], value: string) {
		if (prefix.length === limit) return;
		const name = value
			.replace(/\s+/gu, " ")
			.trim()
			.replace(/(^|\s)@/gu, "$1＠");
		const key = `${kind} ${name}`;
		if (!name || listed.has(key) || !key.toLowerCase().includes(term)) return;
		const group = name.toLowerCase().startsWith(term) ? prefix : other;
		if (group.length < limit) {
			listed.add(key);
			group.push({ kind, name });
		}
	}
	const profile = scope.profiles.find((p) => p.id === scope.id);
	if (profile && scope.enabled) add("Profile", profile.name);
	for (const reference of names?.() ?? []) add(reference.kind, reference.name);
	if (!scope.isolateWorkspaces) {
		if (sources.listProjects) for (const project of scope.projects) add("Project", project.name);
		for (const chat of scope.chats) {
			if (
				chat.id !== channelId &&
				chat.summary &&
				!chat.parentChannelId &&
				!chat.movedTo &&
				chat.agentId === agentId
			)
				add("Chat", chat.summary);
		}
	}
	for (const connection of catalogue.connections) {
		if (connection.ready) for (const model of connection.models) add("Model", model.label);
	}
	return [...prefix, ...other].slice(0, limit);
}

function mentionText(item: Mention, atEnd: boolean) {
	const space = atEnd ? " " : "";
	if (!("path" in item)) {
		const title = item.name.startsWith("/") ? `“${item.name}”` : item.name;
		return `${title} (${item.kind.toLowerCase()})${space}`;
	}
	if (item.kind === "directory") return `@${/^[\w./-]+$/.test(item.path) ? "" : '"'}${item.path}/`;
	const path = /^[\w-][\w./-]{0,240}\.[\w-]+$/.test(item.path) ? item.path : `"${item.path}"`;
	return `@${path}${space}`;
}

function mentionQuery(text: string, caret: number) {
	if (caret < 1 || (caret < text.length && !/\s/.test(text[caret] ?? ""))) return;
	const line = text.slice(text.lastIndexOf("\n", caret - 1) + 1, caret);
	if (/^\s*>/.test(line)) return;
	const match = /(?:^|\s)(@(?:"([^"\r\n]*)|([^\s"]*)))$/u.exec(line);
	if (!match?.[1] || match[1].length > 258) return;
	const path = match[2] ?? match[3] ?? "";
	const split = path.lastIndexOf("/");
	const folder = path.slice(0, split + 1);
	if (folder && !mentionPath(folder.slice(0, -1), true)) return;
	return {
		start: caret - match[1].length,
		names: !folder && match[2] === undefined,
		folder: folder.slice(0, -1) || ".",
		prefix: path.slice(split + 1),
	};
}

export function useMentions(agentId: string, channelId: string, text: string, sources: Sources | null) {
	const [caret, setCaret] = useState(-1);
	const query = sources ? mentionQuery(text, caret) : undefined;
	const listFiles = !!(query && sources?.listFiles && Array.from(fileMentions(text)).length < maxFileMentions);
	const folder = query?.folder ?? ".";
	const { data, isPending } = useQuery({
		queryKey: ["workspace-files", agentId, channelId, folder],
		queryFn: () => api.listWorkspaceFiles(agentId, folder, channelId),
		enabled: listFiles,
		retry: false,
	});
	const files =
		listFiles && query && data
			? data.entries.filter(
					(entry) =>
						entry.name.toLowerCase().startsWith(query.prefix.toLowerCase()) &&
						mentionPath(entry.path, entry.kind === "directory") &&
						(entry.kind === "directory" || entry.sizeBytes <= mentionByteLimit),
				)
			: [];
	const complete = files.some((file) => file.kind === "file" && file.name === query?.prefix);

	const names =
		!complete && sources && query?.names && !(listFiles && isPending)
			? suggestions(sources, agentId, channelId, query.prefix)
			: [];
	const label = names.length ? (files.length ? "Files and names" : "Mention by name") : "Workspace files";

	function insert(item: Mention, field: HTMLTextAreaElement) {
		if (!query || field.value !== text) return;
		const replacement = mentionText(item, caret === text.length);
		field.focus();
		field.setRangeText(replacement, query.start, caret, "end");
		setCaret(field.selectionEnd);
		return field.value;
	}

	const mentions = complete ? [] : names.length ? [...files.slice(0, 3), ...names, ...files.slice(3)] : files;
	return { mentions, label, insert, setCaret };
}
