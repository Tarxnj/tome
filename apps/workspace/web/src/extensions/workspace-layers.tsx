import { MessageRegistry, type TranslationContribution } from "@tome/kit/messages";
import type { WorkspaceView } from "@tome/shared";
import { useUiExtensions, useWorkspacePlugins } from "../../../plugins/extension-manager/web/ui-extensions";
import { ControlDefinitionError, controlFailure, sendControlCheck, type ControlCheck } from "./workspace-feedback";
import { MessageScope, useLabels } from "@/lib/language";
import { useEffect, useMemo, useReducer, useState, type ReactNode } from "react";
import { useInstalledAdditions, type WorkspaceAddition } from "./workspace-additions";
import { Selection, type Workspace, type WorkspaceInfo } from "./workspace-context";
import { workspaceFileName } from "./workspace-files";
import { Additions, indexParts, type WorkspacePart } from "./workspace-parts";

type Load = (source: string, signal: AbortSignal, hostName?: string) => Promise<Partial<Workspace>>;
type Layer = WorkspaceAddition | WorkspaceView;
type Ready = {
	views?: Partial<Workspace>;
	parts: WorkspacePart[];
	commands: Workspace["commands"];
	inputHandlers: Workspace["inputHandlers"];
	messages: Workspace["messages"];
	translations: Workspace["translations"];
};

async function additions(item: Layer, load: Load, signal: AbortSignal): Promise<Ready> {
	const {
		AbovePrompt,
		commands,
		inputHandlers,
		messages,
		translations,
		parts = [],
		...views
	} = await load(item.source, signal, "apiVersion" in item ? item.name : undefined);
	const replaces = "apiVersion" in item && Object.keys(views).length !== 0;
	if (
		!replaces &&
		!AbovePrompt &&
		!commands &&
		!inputHandlers &&
		!messages?.length &&
		!translations?.length &&
		!parts.length
	)
		throw new ControlDefinitionError("No additional controls.");
	return {
		...(replaces && { views }),
		commands,
		inputHandlers,
		messages,
		translations,
		parts: AbovePrompt ? [{ slot: "AbovePrompt", render: AbovePrompt }, ...parts] : parts,
	};
}

type Receipt = { item: Layer; result?: Ready | ControlCheck };
function receive(previous: Map<Layer, Ready | ControlCheck>, { item, result }: Receipt) {
	const next = new Map(previous);
	if (result === undefined) next.delete(item);
	else next.set(item, result);
	return next;
}

// Each import settles independently. Switching scope retires its receipt before another file can publish.
const success = { state: "loaded" } as const;
function LoadControls({
	item,
	load,
	publish,
	revision,
	check,
}: {
	item: Layer;
	load: Load;
	publish: (update: Receipt) => void;
	revision: string | undefined;
	check: ControlCheck | undefined;
}) {
	useEffect(() => {
		if (!check || !revision || !("apiVersion" in item)) return;
		const report = () => sendControlCheck(revision, item.name, check);
		// Give a rendering boundary a chance to report a broken control before announcing success.
		const timer = setTimeout(report, check.state === "loaded" ? 60 : 0);
		window.addEventListener("tome:reconnected", report);
		return () => {
			clearTimeout(timer);
			window.removeEventListener("tome:reconnected", report);
		};
	}, [revision, item, check]);
	useEffect(() => {
		const controller = new AbortController();
		function settle(result: Ready | ControlCheck) {
			if (!controller.signal.aborted) publish({ item, result });
		}
		void additions(item, load, controller.signal).then(settle, (error) => settle(controlFailure("load", error)));
		return () => {
			controller.abort();
			publish({ item });
		};
	}, [item, load, publish]);
	return null;
}

function layerName(item: Layer) {
	return "apiVersion" in item ? item.name : `${item.name}.mjs`;
}

type Props = { manager: boolean; info: WorkspaceInfo; base: Workspace; load: Load; children: ReactNode };
export function WorkspaceLayers({ manager, info, base, load, children }: Props) {
	const installed = useInstalledAdditions();
	const { workspaceRevision } = useUiExtensions();
	const workspaces = useWorkspacePlugins(info.projectId, manager);
	const items = useMemo(() => {
		if (manager) return [];
		const items: Layer[] = installed.filter(
			(item) => item.enabled && (item.projectId === null || item.projectId === info.projectId),
		);
		for (const { view } of workspaces) items.push(view);
		return items;
	}, [installed, workspaces, manager, info.projectId]);
	const [loaded, publish] = useReducer(receive, new Map());
	const [errors, setErrors] = useState(new Map<WorkspacePart, ControlCheck>());
	const { slots, value, failures, active, registry, checks } = useMemo(() => {
		const active = new Map<WorkspacePart, ControlCheck>();
		const checks = new Map<string, ControlCheck>();
		function fail(part: WorkspacePart, error: unknown) {
			setErrors((prior) => (prior.has(part) ? prior : new Map(prior).set(part, controlFailure("render", error))));
		}
		const sources: { name: string; parts: (WorkspacePart | null)[] }[] = [];
		const commands = [...(base.commands ?? [])];
		const replacements: Partial<Workspace> = {};
		const inputHandlers = [...(base.inputHandlers ?? [])];
		const registry = new MessageRegistry();
		const contributions: { name: string; contribution: TranslationContribution }[] = [];
		function registerMessages(name: string, source: Pick<Workspace, "messages" | "translations">) {
			for (const definition of source.messages ?? []) {
				try {
					registry.register(definition);
				} catch (error) {
					checks.set(name, controlFailure("messages", error));
				}
			}
			for (const contribution of source.translations ?? []) contributions.push({ name, contribution });
		}
		registerMessages(workspaceFileName(info.workspaceId), base);
		function register(name: string, parts: WorkspacePart[]) {
			const visible = parts.map((part) => {
				const issue = errors.get(part);
				if (!issue) return part;
				active.set(part, issue);
				checks.set(name, issue);
				return null;
			});
			sources.push({ name, parts: visible });
		}
		if (base.parts) register(workspaceFileName(info.workspaceId), base.parts);
		for (const item of items) {
			const name = layerName(item);
			const ready = loaded.get(item);
			if (ready && "state" in ready) checks.set(name, ready);
			else if (ready) {
				checks.set(name, success);
				if (ready.views && !info.workspaceId) Object.assign(replacements, ready.views);
				register(name, ready.parts);
				registerMessages(name, ready);
				if (ready.commands) commands.push(...ready.commands);
				if (ready.inputHandlers) inputHandlers.push(...ready.inputHandlers);
			}
		}
		for (const { name, contribution } of contributions) {
			try {
				registry.addTranslations(contribution);
			} catch (error) {
				checks.set(name, controlFailure("translations", error));
			}
		}
		return {
			registry,
			slots: indexParts(sources, fail),
			value: {
				...base,
				...replacements,
				...(commands.length > 0 && { commands }),
				...(inputHandlers.length > 0 && { inputHandlers }),
			},
			checks,
			failures: Array.from(checks).flatMap(([name, check]) => (check.state === "failed" ? [name] : [])),
			active,
		};
	}, [base, errors, info.workspaceId, items, loaded]);
	// Release failed renderers when the module is disabled, removed or replaced.
	if (active.size < errors.size) setErrors(active);
	return (
		<MessageScope registry={registry}>
			<Selection.Provider value={value}>
				<Additions.Provider value={slots}>
					{items.map((item) => (
						<LoadControls
							key={layerName(item)}
							item={item}
							load={load}
							publish={publish}
							revision={workspaceRevision}
							check={checks.get(layerName(item))}
						/>
					))}
					{children}
					{failures.length > 0 && <ControlWarning key={failures.join("/")} names={failures} />}
				</Additions.Provider>
			</Selection.Provider>
		</MessageScope>
	);
}

export function ManagePlugins() {
	const t = useLabels();
	return (
		<a className="text-sm font-medium underline underline-offset-2" href="/settings/extensions">
			{t("Manage plugins")}
		</a>
	);
}

function ControlWarning({ names }: { names: string[] }) {
	const [hidden, dismiss] = useState(false);
	const t = useLabels();
	if (hidden) return null;
	return (
		<div
			className="fixed inset-x-3 top-[max(1rem,env(safe-area-inset-top))] z-50 mx-auto flex max-w-md items-start gap-2 rounded-xl border border-border bg-card p-3 text-sm shadow-lg"
			role="alert"
		>
			<div className="max-h-[25svh] min-w-0 flex-1 overflow-y-auto wrap-anywhere">
				{t("Could not load controls from {name}.", {
					name: names.join(", "),
				})}{" "}
				<ManagePlugins />
			</div>
			<button
				type="button"
				className="min-h-8 shrink-0 rounded-lg px-2 text-muted-foreground hover:bg-accent hover:text-foreground"
				onClick={() => dismiss(true)}
			>
				{t("Dismiss")}
			</button>
		</div>
	);
}
