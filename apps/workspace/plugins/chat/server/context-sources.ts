import { randomUUID } from "node:crypto";
import { conversationId } from "@tome/agent";
import type { ImageContent } from "@tome/ai";
import { HttpError } from "@tome/kit/http";
import { raceWithAbort } from "@tome/kit/platform";
import { mentionName, readSchema, type ExtensionSuggestion } from "@tome/shared";
import { Type } from "typebox";
import { AgentContextState, restrictTools, type AgentContextValue } from "../../../src/agent-context.js";
import type { ContextResource, ContextScope, ContextSource } from "../../../src/extensions/agent-extension.js";
import { sha256Hex } from "../../../src/security.js";
import { extensionPolicies, type ApprovalPolicy } from "../../approvals/server/approval-extension.js";
import {
	approvalReason,
	approvalScope,
	matchesApprovalRule,
	requiresManagedConfirmation,
} from "../../approvals/server/policy.js";
import { checkedFormat, modelImageByteLimit } from "../../providers/server/model-images.js";
import { hasGuestAccess } from "../../sharing/server/inherited-access.js";
import type { ChannelHost } from "./channel-lifecycle.js";

export const contextExcerptLimit = 6000;
export type ReadContextSources = (refs: readonly ExtensionSuggestion[]) => ReturnType<typeof readContextSources>;

const Resources = Type.Array(
	Type.Object(
		{
			id: Type.String({ minLength: 1, maxLength: 128 }),
			name: Type.String({ minLength: 1, maxLength: 512 }),
			revision: Type.String({ minLength: 1, maxLength: 128 }),
			includesImage: Type.Boolean(),
		},
		{ additionalProperties: false },
	),
	{ maxItems: 32 },
);

type Grant = {
	readonly name: string;
	readonly source: ContextSource;
	readonly scope: Omit<ContextScope, "signal">;
	readonly tools: readonly string[];
	readonly workspaceDir: string;
};
type ListedResource = Grant & {
	readonly resource: ContextResource;
	readonly suggestion: ExtensionSuggestion;
};

// A replacement can reuse the resource ids of a previous instance. Old drafts must be reselected.
const instances = new WeakMap<ContextSource, string>();
function identity(source: ContextSource) {
	let token = instances.get(source);
	if (!token) {
		token = randomUUID();
		instances.set(source, token);
	}
	return token;
}

const contextDeadline = () => AbortSignal.timeout(5_000);

function checkDeadline(signal: AbortSignal) {
	if (signal.aborted) throw new HttpError(504, "Attaching context timed out. Try again or remove the attachment.");
}

async function bounded<T>(signal: AbortSignal, run: () => T | Promise<T>): Promise<T> {
	signal.throwIfAborted();
	return raceWithAbort(Promise.resolve(run()), signal);
}

async function grants(host: ChannelHost, channelId: string, selected?: readonly ExtensionSuggestion[]) {
	const { db } = host;
	const extensions = host.extensions();
	const sources = extensions.filter(
		(ext) => ext.contextSource && (!selected || selected.some((ref) => ref.source === ext.name)),
	);
	if (!sources.length || db.isolateWorkspaces) return [];
	const channel = await db.getChannel(channelId);
	if (
		channel?.startedBy !== "user" ||
		channel.movedTo ||
		channel.movePending ||
		(await hasGuestAccess(db.sqlite, channelId))
	)
		return [];
	const agent = await db.getAgent(channel.agentId, channelId);
	if (!agent || agent.paused || agent.hidden || agent.projectMachine) return [];
	const context = await host.workspace.store.getState<AgentContextValue>(
		conversationId(channel.runtimeConversationId),
		AgentContextState.namespace,
	);
	if (
		!context ||
		context.channelId !== channelId ||
		context.agentId !== agent.id ||
		context.machine ||
		context.readOnly
	)
		return [];
	const tools = restrictTools(
		await host.workspace.availableTools(agent, false, true, context.assignedDocument, channelId),
		context.allowedTools,
	);
	const scope = { channelId, agentId: agent.id, profileId: channel.profileId };
	const rules = await db.approvals.listRules();
	const { askFirst } = await db.getSettings();
	const allowed: Grant[] = [];
	for (const { name, contextSource: source } of sources) {
		if (!source || !tools.includes(source.tool)) continue;
		const { tool } = source;
		if (requiresManagedConfirmation(db.policy, tool)) continue;
		const toolScope = approvalScope(tool, { context: "list" }, agent.workspaceDir);
		const matches = (rule: (typeof rules)[number]) => matchesApprovalRule(rule, agent.id, tool, toolScope);
		const rule =
			rules.find((r) => r.agentId === agent.id && matches(r)) ?? rules.find((r) => r.agentId === "*" && matches(r));
		if (rule && rule.decision !== "allow") continue;
		if (
			!rule &&
			approvalReason(tool, {
				agentMode: agent.toolPolicy,
				chatMode: channel.approvalMode,
				askFirst,
				remote: false,
				sandboxed: false,
				readOnlyChild: false,
				broaderDelegation: false,
			}) &&
			!(await db.approvals.hasConversationAllowance(channelId, agent.id, tool, toolScope))
		)
			continue;
		allowed.push({ name, source, scope, tools, workspaceDir: agent.workspaceDir });
	}
	return extensions === host.extensions() ? allowed : [];
}

function currentGrant(current: readonly Grant[], prior: Grant) {
	return current.find(
		({ name, source, scope, workspaceDir }) =>
			workspaceDir === prior.workspaceDir &&
			name === prior.name &&
			source === prior.source &&
			scope.agentId === prior.scope.agentId &&
			scope.profileId === prior.scope.profileId,
	);
}

async function listResources(
	grant: Grant,
	signal: AbortSignal,
	review: ApprovalPolicy,
	selected?: readonly ExtensionSuggestion[],
): Promise<ListedResource[]> {
	const { scope, source } = grant;
	const request = { tool: source.tool, agentId: scope.agentId, channelId: scope.channelId };
	if (await review({ ...request, args: { context: "list" } })) return [];
	signal.throwIfAborted();
	const rows = readSchema(Resources, await source.list({ ...scope, signal }));
	if (new Set(rows.map((row) => row.id)).size !== rows.length) return [];
	const items: ListedResource[] = [];
	for (const row of rows) {
		signal.throwIfAborted();
		const { id, includesImage } = row;
		const name = mentionName(row.name);
		if (!name || (selected && !selected.some((ref) => ref.source === grant.name && ref.id === id))) continue;
		if (await review({ ...request, args: { context: "read", id } })) continue;
		const owner = [scope, grant.workspaceDir, grant.name, identity(source), source.tool];
		const revision = sha256Hex(JSON.stringify([owner, id, name, includesImage, row.revision]));
		items.push({
			...grant,
			resource: { ...row },
			suggestion: { kind: "Extension", source: grant.name, id, name, includesImage, revision },
		});
	}
	return items;
}

async function directory(
	host: ChannelHost,
	channelId: string,
	signal: AbortSignal,
	selected?: readonly ExtensionSuggestion[],
) {
	const extensions = host.extensions();
	const allowed = await grants(host, channelId, selected);
	if (!allowed.length || extensions !== host.extensions()) return [];
	const review = extensionPolicies(extensions);
	// A broken source must not disclose private callback errors or hide other suggestions.
	const results = await Promise.all(
		allowed.map((grant) => bounded(signal, () => listResources(grant, signal, review, selected)).catch(() => [])),
	);
	// The plugin may have awaited an external service while the owner changed access.
	const current = await grants(host, channelId, selected);
	if (selected) checkDeadline(signal);
	if (extensions !== host.extensions()) return [];
	const items: ListedResource[] = [];
	for (const item of results.flat()) {
		const grant = currentGrant(current, item);
		if (grant) items.push({ ...item, ...grant });
		if (items.length === 128) break;
	}
	return items;
}

export async function listContextSuggestions(host: ChannelHost, channelId: string) {
	return (await directory(host, channelId, contextDeadline())).map((item) => item.suggestion);
}

export const unavailable = (name: string) =>
	new HttpError(403, `Cannot attach “${name}”. Check access or remove its context from the draft.`);
const changed = (name: string) => new HttpError(409, `“${name}” changed. Remove its context and select it again.`);

function resolve(items: readonly ListedResource[], ref: ExtensionSuggestion) {
	const item = items.find(({ suggestion }) => suggestion.source === ref.source && suggestion.id === ref.id);
	if (!item) throw unavailable(ref.name);
	const { name, revision, includesImage } = item.suggestion;
	if (name !== ref.name || revision !== ref.revision || includesImage !== ref.includesImage) throw changed(ref.name);
	return item;
}

export async function readContextSources(
	host: ChannelHost,
	channelId: string,
	refs: readonly ExtensionSuggestion[],
	vision: boolean,
) {
	const images: ImageContent[] = [];
	const subjects = [];
	let remaining = modelImageByteLimit;
	const signal = contextDeadline();
	const available = await directory(host, channelId, signal, refs);
	const selections = refs.map((ref) => resolve(available, ref));
	if (!vision && refs.some((ref) => ref.includesImage))
		throw new HttpError(400, "Choose a model with image input or detach the image context.");
	for (const item of selections) {
		const { source, scope, resource, suggestion } = item;
		const { name } = suggestion;
		if (subjects.length && !currentGrant(await grants(host, channelId, [suggestion]), item)) throw unavailable(name);
		const result = await bounded(signal, () => source.read({ ...scope, signal }, { ...resource })).catch(
			() => undefined,
		);
		checkDeadline(signal);
		if (!result) throw unavailable(name);
		if (
			result.id !== resource.id ||
			result.revision !== resource.revision ||
			result.name !== resource.name ||
			result.includesImage !== resource.includesImage ||
			!!result.image !== resource.includesImage
		)
			throw changed(name);
		if (typeof result.text !== "string" || !result.text.trim()) throw unavailable(name);
		if (result.text.length > contextExcerptLimit)
			throw new HttpError(413, `“${name}” exceeds the context text limit.`);
		if (result.image) {
			const { data, mimeType } = result.image;
			if (!(data instanceof Uint8Array) || typeof mimeType !== "string") throw unavailable(name);
			remaining -= data.byteLength;
			if (remaining < 0) throw new HttpError(413, "Context images must total at most 20 MB.");
			try {
				const bytes = Buffer.from(data);
				const format = checkedFormat(bytes, mimeType);
				images.push({ type: "image", data: bytes.toString("base64"), mimeType: format.mimeType });
			} catch {
				throw new HttpError(400, `“${name}” did not return a supported image.`);
			}
		}
		subjects.push({
			kind: "Extension",
			source: suggestion.source,
			id: suggestion.id,
			name,
			text: result.text,
			...(result.image && { image: images.length }),
		});
	}
	// Extension reads can await external work. A revoked grant or replaced plugin invalidates the whole selection.
	const current = await directory(host, channelId, signal, refs);
	for (const item of selections) {
		const fresh = resolve(current, item.suggestion);
		if (fresh.source !== item.source) throw changed(item.suggestion.name);
	}
	return { subjects, images, tools: current[0]?.tools ?? [] };
}
