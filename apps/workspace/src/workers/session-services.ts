import type { Management, ManagementCall } from "../../plugins/extension-manager/server/management-tools.js";
import type { PreviewHost } from "../../plugins/preview/server/output-watcher.js";
import type { RequestPort } from "../../plugins/execution/server/agent-ports.js";
import type { RequestWidget, WidgetCall } from "../../plugins/attachments/server/widget-actions.js";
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
	| { method: "management"; call: ManagementCall }
	| { method: "canManage"; channel: string; conversation: number }
	| { method: "settlePreview"; path: string; since: number }
	| { method: "preview"; channelId: string; entry: string }
	| { method: "port"; request: Parameters<RequestPort>[0] }
	| { method: "widget"; request: WidgetCall }
	| { method: "app"; request: ConnectedCall }
	| { method: "renew"; provider: string }
	| { method: "status"; agentId: string; dir: string }
	| BrowserCall;

type HostResults = {
	management: Awaited<ReturnType<Management["invoke"]>>;
	canManage: boolean;
	preview: string;
	settlePreview: Awaited<ReturnType<PreviewHost["settleWrite"]>>;
	port: string;
	widget: string;
	renew: Awaited<ReturnType<RenewAccount>>;
	app: Awaited<ReturnType<ConnectedApps["invoke"]>>;
	status: BrowserStatus;
} & { [K in BrowserAction]: Awaited<ReturnType<ToolComputer[K]>> };

export type CallHost = <Request extends HostCall>(
	request: Request,
	signal?: AbortSignal,
	report?: (text: string) => void,
) => Promise<HostResults[Request["method"]]>;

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
		preview,
		requestPort,
		requestWidget,
		management,
	}: {
		management?: Management;
		preview?: PreviewHost;
		requestPort?: RequestPort;
		requestWidget?: RequestWidget;
		computer: ToolComputer;
		apps: ConnectedApps;
		renew: RenewAccount;
	},
	call: HostCall,
	signal: AbortSignal,
	report?: (text: string) => void,
) {
	switch (call.method) {
		case "management":
			if (!management) throw new Error("Work on this device is unavailable.");
			return management.invoke(call.call, signal);
		case "canManage":
			return management?.allowed(call.channel, call.conversation) ?? false;
		case "settlePreview":
			return preview?.settleWrite(call.path, call.since);
		case "preview":
			if (!preview) throw new Error("Live preview is disabled.");
			return preview.open(call.channelId, call.entry);
		case "port":
			if (!requestPort) throw new Error("SSH forwarding is disabled.");
			return requestPort(call.request, signal);
		case "widget":
			if (!requestWidget) throw new Error("Widget actions are disabled.");
			return requestWidget(call.request, signal);
		case "renew":
			return renew(call.provider, signal);
		case "app":
			return apps.invoke(call.request, signal, report);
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

export function sessionComputer(call: CallHost, recordActivity: (entry: BrowserActivity) => void): ToolComputer {
	return {
		getStatus: (agentId, dir) => call({ method: "status", agentId, dir }),
		recordActivity,
		navigate: (agent, dir, url, options) =>
			call({ method: "navigate", args: [agent, dir, url, channelOptions(options)] }, options?.signal),
		readPage: (agent, dir, options) =>
			call({ method: "readPage", args: [agent, dir, channelOptions(options)] }, options?.signal),
		snapshotPage: (agent, dir, options) =>
			call({ method: "snapshotPage", args: [agent, dir, channelOptions(options)] }, options?.signal),
		captureScreenshotBase64: (agent, dir, options) =>
			call({ method: "captureScreenshotBase64", args: [agent, dir] }, options?.signal),
		click: (agent, dir, target, options) =>
			call({ method: "click", args: [agent, dir, target, channelOptions(options)] }, options?.signal),
		typeText: (agent, dir, input, options) =>
			call({ method: "typeText", args: [agent, dir, input, channelOptions(options)] }, options?.signal),
		pressKey: (agent, dir, key, options) =>
			call({ method: "pressKey", args: [agent, dir, key, channelOptions(options)] }, options?.signal),
		scroll: (agent, dir, x, y, options) =>
			call({ method: "scroll", args: [agent, dir, x, y, channelOptions(options)] }, options?.signal),
	};
}
