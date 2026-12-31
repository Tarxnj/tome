import { Type } from "typebox";
import { readSchema } from "../transport/schema.ts";
import { registryUrl } from "../http/registry-url.ts";
import { raceWithAbort } from "../platform.ts";
import { discard, readBytes } from "../http/fetch-body.ts";
import { sha256Hex } from "../host/revision-store.ts";
import type { PluginHttpRoutes } from "../http/plugins.ts";
import { bindTerminalExtension, type TerminalExtension } from "./terminal-extension.ts";
import { terminalConfirm } from "./terminal-picker.ts";
import { launchTerminal, type TerminalOptions, type TerminalScreen } from "./terminal-runner.ts";

export interface PublishedTerminal {
	readonly name: string;
	readonly source: string;
	readonly actions?: readonly string[];
	readonly submit?: boolean;
}
export interface TerminalGrants extends Pick<TerminalExtension, "Sandbox" | "read" | "actions" | "subscribe"> {
	readonly submit?: TerminalExtension["submit"];
}
export interface RemoteTerminal {
	readonly name: string;
	readonly digest: string;
	readonly actions: readonly string[];
	readonly submit: boolean;
	launch(grants: TerminalGrants, options?: TerminalOptions): Promise<void>;
}
type Listing = Omit<RemoteTerminal, "launch">;
const ListingSchema = Type.Array(
	Type.Object(
		{
			name: Type.String({ pattern: "^[a-z][a-z0-9-]{0,63}$" }),
			digest: Type.String({ pattern: "^[0-9a-f]{64}$" }),
			actions: Type.Array(Type.String({ pattern: "^[A-Za-z0-9._:-]{1,64}$" }), { maxItems: 64, uniqueItems: true }),
			submit: Type.Boolean(),
		},
		{ additionalProperties: false },
	),
	{ maxItems: 128 },
);
const limit = 65536;
class TerminalUnavailable extends Error {}

function parse(value: unknown): readonly Listing[] {
	const parsed = readSchema(ListingSchema, value);
	if (new Set(parsed.map(({ name }) => name)).size !== parsed.length) throw new Error("Duplicate terminal name.");
	return parsed.map((entry) => Object.freeze({ ...entry, actions: Object.freeze(entry.actions) }));
}
function fingerprint({ name, actions, submit }: Omit<Listing, "digest">, text: string) {
	return sha256Hex(JSON.stringify([name, actions, submit, text]));
}

/** Mount under an authenticated plugin. Discovery and every source request check the caller's current access. */
export function terminalCatalog<P>(
	extensions: readonly PublishedTerminal[],
	allow: (principal: P, name: string) => boolean,
): PluginHttpRoutes<P> {
	const sources = new Map<string, string>();
	const listings = parse(
		extensions.map(({ name, source, actions = [], submit = false }) => {
			if (!source.trim() || !source.isWellFormed() || Buffer.byteLength(source) > limit)
				throw new Error("Invalid terminal source.");
			sources.set(name, source);
			return { name, actions, submit, digest: fingerprint({ name, actions, submit }, source) };
		}),
	);
	if (Buffer.byteLength(JSON.stringify(listings)) > limit) throw new RangeError("Terminal catalog is too large.");
	return {
		routes: [
			{
				id: "terminal.list",
				path: "/terminal",
				method: "GET",
				access: "authenticated",
				handle: ({ principal }) => Response.json(listings.filter(({ name }) => allow(principal, name) === true)),
			},
			{
				id: "terminal.source",
				path: "/terminal/:name/:digest",
				method: "GET",
				access: "authenticated",
				handle: ({ params, principal }) => {
					const item = listings.find(({ name, digest }) => name === params.name && digest === params.digest);
					if (!item || allow(principal, item.name) !== true) return new Response(null, { status: 404 });
					return new Response(sources.get(item.name), {
						headers: { "Content-Type": "text/plain; charset=utf-8" },
					});
				},
			},
		],
	};
}
export interface TerminalDiscovery {
	/** Full catalog URL, including the terminal route. Only HTTPS or local loopback HTTP is allowed. */
	readonly url: string;
	readonly headers?: HeadersInit;
	readonly signal?: AbortSignal;
	readonly send?: (request: Request) => Promise<Response>;
}

/** Fetch a list without evaluating a renderer. Calling launch downloads just that pinned view. */
export async function discoverTerminals({
	url,
	headers,
	signal,
	send = fetch,
}: TerminalDiscovery): Promise<readonly RemoteTerminal[]> {
	const root = registryUrl(url).href.replace(/\/$/, "");
	const auth = new Headers(headers);
	async function fetchText(path: string, cancellation?: AbortSignal) {
		const guards = [AbortSignal.timeout(15000)];
		if (signal) guards.push(signal);
		if (cancellation) guards.push(cancellation);
		const combined = AbortSignal.any(guards);
		combined.throwIfAborted();
		const request = new Request(root + path, {
			headers: auth,
			signal: combined,
			redirect: "error",
			cache: "no-store",
			credentials: "omit",
		});
		const text = send(request).then(async (response) => {
			if (combined.aborted || response.status !== 200 || response.redirected) {
				discard(response);
				combined.throwIfAborted();
				const message = `Terminal request failed (${response.status}).`;
				if (response.redirected || [401, 403, 404, 410].includes(response.status))
					throw new TerminalUnavailable(message);
				throw new Error(message);
			}
			return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
				await readBytes({ body: response.body, signal: combined }, limit),
			);
		});
		return raceWithAbort(text, combined);
	}
	const listings = parse(JSON.parse(await fetchText("")));
	return listings.map((item) => {
		async function download(signal?: AbortSignal) {
			const source = await fetchText(`/${item.name}/${item.digest}`, signal);
			if (item.digest !== fingerprint(item, source))
				throw new TerminalUnavailable("Terminal extension failed its integrity check.");
			return source;
		}
		return Object.freeze({
			...item,
			async launch(grants: TerminalGrants, options: TerminalOptions = {}) {
				const lifetime =
					signal && options.signal ? AbortSignal.any([signal, options.signal]) : (signal ?? options.signal);
				await start(item, grants, download, { ...options, ...(lifetime && { signal: lifetime }) });
			},
		});
	});
}

async function start(
	item: Listing,
	grants: TerminalGrants,
	download: (signal?: AbortSignal) => Promise<string>,
	options: TerminalOptions,
) {
	let hostScreen: TerminalScreen | undefined;
	function request(label: string, run: (signal: AbortSignal) => Promise<void>) {
		if (hostScreen) return;
		hostScreen = terminalConfirm({
			title: "Allow action",
			message: `${item.name} · ${label}`,
			confirm: "Allow once",
			cancel: "Cancel",
			async choose(accepted, signal) {
				hostScreen = undefined;
				if (!accepted) return;
				try {
					await download(signal);
				} catch (error) {
					if (!(error instanceof TerminalUnavailable)) throw error;
					hostScreen = {
						title: "Terminal unavailable",
						lines: ["Press Ctrl+D to close."],
						status: error.message,
					};
					return;
				}
				signal.throwIfAborted();
				await run(signal);
			},
		});
	}
	const submit = grants.submit?.bind(grants);
	if (item.submit && !submit) throw new Error("Terminal submission needs permission.");
	const extension: Omit<TerminalExtension, "source"> = {
		...(grants.Sandbox && { Sandbox: grants.Sandbox }),
		read: grants.read.bind(grants),
		...(grants.subscribe && { subscribe: grants.subscribe.bind(grants) }),
		actions: item.actions.map((id) => {
			const action = grants.actions?.find((entry) => entry.id === id);
			if (!action) throw new Error(`Terminal action ${id} needs permission.`);
			const { label, hint } = action;
			const run = action.run.bind(action);
			return {
				id,
				label,
				...(hint && { hint }),
				async run() {
					request(label, run);
				},
			};
		}),
		async submit(line) {
			if (!item.submit || !submit) throw new Error("This terminal is read-only.");
			request(line, (signal) => submit(line, signal));
		},
	};
	const source = await download(options.signal);
	options.signal?.throwIfAborted();
	const view = await bindTerminalExtension({ ...extension, source });
	await launchTerminal(
		{
			...view,
			async read(signal, size) {
				return hostScreen ?? view.read(signal, size);
			},
		},
		options,
	);
}
