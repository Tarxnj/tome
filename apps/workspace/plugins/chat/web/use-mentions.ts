import { useQuery } from "@tanstack/react-query";
import {
	mentionLabel,
	mentionName,
	type ContextMention,
	type ExtensionSuggestion,
	type ModelCatalogue,
	type WorkspaceFileEntry,
} from "@tome/shared";
import type { useWorkspaceScope } from "../../agents/web/workspace-scope";
import { useEffect, useMemo, useState } from "react";
import { inputQuery, suggestInput, type InputHandler, type Insertion } from "@/extensions/workspace-input";
import { api } from "@/lib/workspace-api";
import { fileMentions, maxFileMentions, mentionByteLimit, mentionPath } from "../../coding/file-mentions";

export type MentionName = {
	readonly kind: "Profile" | "Person" | "Subagent" | "Chat" | "Project" | "Model" | "App" | "Tool";
	readonly name: string;
	readonly id?: string;
	readonly detail?: string;
};
export type Mention = MentionName | ExtensionSuggestion | WorkspaceFileEntry | Insertion;

interface Sources {
	scope: ReturnType<typeof useWorkspaceScope>;
	catalogue: ModelCatalogue;
	listFiles: boolean;
	listProjects: boolean;
	inputHandlers: readonly InputHandler[] | undefined;
	names?: (() => MentionName[]) | undefined;
}

function suggestions(sources: Sources, agentId: string, channelId: string, query: string) {
	const term = query.toLowerCase();
	const { scope, catalogue, names } = sources;
	const prefix: MentionName[] = [];
	const other: MentionName[] = [];
	const limit = term ? 12 : 4;
	const listed = new Set<string>();
	function add(kind: MentionName["kind"], value: string, id?: string, detail?: string | null) {
		if (prefix.length === limit) return;
		const name = mentionName(value);
		const subject = name.length <= 512 && !scope.isolateWorkspaces ? id : undefined;
		const key = `${kind} ${subject ?? name}`;
		if (!name || listed.has(key) || !`${kind} ${name}`.toLowerCase().includes(term)) return;
		const group = name.toLowerCase().startsWith(term) ? prefix : other;
		if (group.length < limit) {
			listed.add(key);
			group.push({
				kind,
				name,
				...(subject && { id: subject }),
				...(detail && { detail: detail.trim().slice(0, 90) }),
			});
		}
	}
	const profile = scope.profiles.find((p) => p.id === scope.id);
	if (profile && scope.enabled) add("Profile", profile.name, profile.id);
	for (const reference of names?.() ?? []) add(reference.kind, reference.name, reference.id, reference.detail);
	if (!scope.isolateWorkspaces) {
		if (sources.listProjects)
			for (const project of scope.projects) add("Project", project.name, project.id, project.roleDescription);
		for (const chat of scope.chats) {
			if (
				chat.id !== channelId &&
				chat.summary &&
				!chat.parentChannelId &&
				!chat.movedTo &&
				chat.agentId === agentId
			)
				add("Chat", chat.summary, chat.id, chat.opening);
		}
	}
	for (const connection of catalogue.connections) {
		if (connection.ready) for (const model of connection.models) add("Model", model.label);
	}
	const choices = [...prefix, ...other].slice(0, limit);
	return choices.map((item): MentionName => {
		const { kind, id, name, detail } = item;
		if (!id) return { kind, name };
		const same = choices.filter((other) => other.kind === kind && other.name === name);
		if (same.length < 2) return { kind, name, id };
		const hint =
			detail && same.every((other) => other === item || other.detail !== detail) ? detail : `#${id.slice(-8)}`;
		return { kind, name, id, detail: hint };
	});
}

function mentionText(item: Exclude<Mention, Insertion>, atEnd: boolean) {
	const space = atEnd ? " " : "";
	if (!("path" in item)) {
		return mentionLabel(item) + space;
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
	const handlers = query ? undefined : sources?.inputHandlers;
	const profileId = sources?.scope.id ?? agentId;
	const input = useMemo(() => {
		if (!handlers) return;
		const token = inputQuery(handlers, text, caret);
		return token && { token, scope: { agentId, channelId: channelId || null, profileId } };
	}, [handlers, text, caret, agentId, channelId, profileId]);
	const [matches, setMatches] = useState<{ input: typeof input; results: Insertion[] }>();
	useEffect(() => {
		if (input) return suggestInput(input.token, input.scope, (results) => setMatches({ input, results }));
		setMatches(undefined);
		return undefined;
	}, [input]);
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

	const showNames = !complete && sources && query?.names && !(listFiles && isPending);
	const listSources = !!(showNames && channelId && !sources.scope.isolateWorkspaces);
	const extensions = useQuery({
		queryKey: ["context-suggestions", agentId, channelId],
		queryFn: () => api.contextSuggestions(channelId),
		enabled: listSources,
		staleTime: 0,
		gcTime: 0,
		retry: false,
		refetchOnWindowFocus: false,
	});
	const names: Mention[] = showNames ? suggestions(sources, agentId, channelId, query.prefix) : [];
	if (listSources && extensions.isSuccess && !extensions.isFetching) {
		const term = query.prefix.toLowerCase();
		const matching = extensions.data.filter((item) =>
			`${item.name} ${item.source} ${item.id}`.toLowerCase().includes(term),
		);
		names.push(...matching.slice(0, term ? 12 : 4));
	}
	const label = input
		? "Insert in draft"
		: names.length
			? files.length
				? "Files and names"
				: "Mention by name"
			: "Workspace files";

	function insert(item: Mention, field: HTMLTextAreaElement) {
		if (field.value !== text) return;
		if (item.kind === "Insertion") {
			if (!input || !matches?.results.includes(item) || matches.input !== input) return;
			field.focus();
			field.setRangeText(item.text, input.token.start, caret, "end");
			setCaret(-1);
			return { value: field.value, reference: undefined };
		}
		if (!query) return;
		const replacement = mentionText(item, caret === text.length);
		field.focus();
		field.setRangeText(replacement, query.start, caret, "end");
		setCaret(field.selectionEnd);
		let reference: ContextMention | undefined;
		if (item.kind === "Extension") reference = { ...item, start: query.start };
		else if (
			!("path" in item) &&
			item.id &&
			(item.kind === "Profile" || item.kind === "Chat" || item.kind === "Project" || item.kind === "Subagent")
		)
			reference = { kind: item.kind, id: item.id, name: item.name, start: query.start };
		return { value: field.value, reference };
	}

	const mentions = input
		? matches?.input === input
			? matches.results
			: []
		: complete
			? []
			: names.length
				? [...files.slice(0, 3), ...names, ...files.slice(3)]
				: files;
	return { mentions, label, insert, setCaret } as const;
}
