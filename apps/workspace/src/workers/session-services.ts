import type { OpenPreview } from "../../plugins/preview/server/output-watcher.js";
import type { CredentialStore } from "@tome/ai";
import type { ComputerManager } from "../../plugins/computer/server/browser-sessions.js";
import type { ConnectedApps, ConnectedCall } from "../../plugins/connections/server/mcp-connections.js";

const browserActions = [
	"navigate",
	"readPage",
	"snapshotPage",
	"captureScreenshotBase64",
	"click",
	"typeText",
	"pressKey",
	"scroll",
] as const;
type BrowserAction = (typeof browserActions)[number];
type BrowserActivity = Parameters<ComputerManager["recordActivity"]>[0];
type BrowserStatus = Pick<ReturnType<ComputerManager["getStatus"]>, "currentUrl">;
export type ToolComputer = Pick<ComputerManager, BrowserAction> & {
	getStatus(agentId: string, dir: string): BrowserStatus | Promise<BrowserStatus>;
	recordActivity(entry: BrowserActivity): void;
};

type BrowserCall = {
	[K in BrowserAction]: { method: K; args: Parameters<ComputerManager[K]> };
}[BrowserAction];

export type HostCall =
	| { method: "preview"; channelId: string; entry: string }
	| { method: "app"; request: ConnectedCall }
	| { method: "renew"; provider: string }
	| { method: "status"; agentId: string; dir: string }
	| BrowserCall;

export type RenewAccount = (provider: string, signal?: AbortSignal) => Promise<void>;

// Only the host rotates tokens. An interrupted session never writes stale credentials back.
export function sessionCredentials(store: CredentialStore, renew: RenewAccount): CredentialStore {
	const ownerOnly = async () => {
		throw new Error("Change accounts on the host.");
	};
	return {
		list: (options) => store.list(options),
		async read(provider, options) {
			const current = await store.read(provider, options);
			if (current?.type !== "oauth") return current;
			await renew(provider, options?.signal);
			return store.read(provider, options);
		},
		modify: ownerOnly,
		delete: ownerOnly,
	};
}

export async function runHostCall(
	{
		computer,
		apps,
		renew,
		openPreview,
	}: { openPreview?: OpenPreview; computer: ToolComputer; apps: ConnectedApps; renew: RenewAccount },
	call: HostCall,
	signal: AbortSignal,
) {
	switch (call.method) {
		case "preview":
			if (!openPreview) throw new Error("Live preview is disabled.");
			return openPreview(call.channelId, call.entry);
		case "renew":
			return renew(call.provider, signal);
		case "app":
			return apps.invoke(call.request, signal);
		case "status": {
			const { currentUrl } = await computer.getStatus(call.agentId, call.dir);
			return { currentUrl };
		}
		case "navigate":
			return computer.navigate(call.args[0], call.args[1], call.args[2], {
				...channelOptions(call.args[3]),
				signal,
			});
		case "readPage":
			return computer.readPage(call.args[0], call.args[1], { ...channelOptions(call.args[2]), signal });
		case "snapshotPage":
			return computer.snapshotPage(call.args[0], call.args[1], { ...channelOptions(call.args[2]), signal });
		case "captureScreenshotBase64":
			return computer.captureScreenshotBase64(call.args[0], call.args[1], { signal });
		case "click":
			return computer.click(call.args[0], call.args[1], call.args[2], { ...channelOptions(call.args[3]), signal });
		case "typeText":
			return computer.typeText(call.args[0], call.args[1], call.args[2], {
				...channelOptions(call.args[3]),
				signal,
			});
		case "pressKey":
			return computer.pressKey(call.args[0], call.args[1], call.args[2], {
				...channelOptions(call.args[3]),
				signal,
			});
		case "scroll":
			return computer.scroll(call.args[0], call.args[1], call.args[2], call.args[3], {
				...channelOptions(call.args[4]),
				signal,
			});
	}
}

function channelOptions(options?: { channelId?: string | null }) {
	return options?.channelId === undefined ? {} : { channelId: options.channelId };
}

export function sessionComputer(
	call: <T>(request: HostCall, signal?: AbortSignal) => Promise<T>,
	recordActivity: (entry: BrowserActivity) => void,
): ToolComputer {
	return {
		getStatus: (agentId, dir) => call<BrowserStatus>({ method: "status", agentId, dir }),
		recordActivity,
		navigate: (agent, dir, url, options) =>
			call<Awaited<ReturnType<ToolComputer["navigate"]>>>(
				{ method: "navigate", args: [agent, dir, url, channelOptions(options)] },
				options?.signal,
			),
		readPage: (agent, dir, options) =>
			call<Awaited<ReturnType<ToolComputer["readPage"]>>>(
				{ method: "readPage", args: [agent, dir, channelOptions(options)] },
				options?.signal,
			),
		snapshotPage: (agent, dir, options) =>
			call<Awaited<ReturnType<ToolComputer["snapshotPage"]>>>(
				{ method: "snapshotPage", args: [agent, dir, channelOptions(options)] },
				options?.signal,
			),
		captureScreenshotBase64: (agent, dir, options) =>
			call<Awaited<ReturnType<ToolComputer["captureScreenshotBase64"]>>>(
				{ method: "captureScreenshotBase64", args: [agent, dir] },
				options?.signal,
			),
		click: (agent, dir, target, options) =>
			call<Awaited<ReturnType<ToolComputer["click"]>>>(
				{ method: "click", args: [agent, dir, target, channelOptions(options)] },
				options?.signal,
			),
		typeText: (agent, dir, input, options) =>
			call<Awaited<ReturnType<ToolComputer["typeText"]>>>(
				{ method: "typeText", args: [agent, dir, input, channelOptions(options)] },
				options?.signal,
			),
		pressKey: (agent, dir, key, options) =>
			call<Awaited<ReturnType<ToolComputer["pressKey"]>>>(
				{ method: "pressKey", args: [agent, dir, key, channelOptions(options)] },
				options?.signal,
			),
		scroll: (agent, dir, x, y, options) =>
			call<Awaited<ReturnType<ToolComputer["scroll"]>>>(
				{ method: "scroll", args: [agent, dir, x, y, channelOptions(options)] },
				options?.signal,
			),
	};
}
