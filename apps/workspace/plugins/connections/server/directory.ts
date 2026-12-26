import { cancelStream } from "@tome/ai/utils/abort";
import { readSchema, trySchema, type DirectoryApp } from "@tome/shared";
import { Type } from "typebox";
import { HttpError } from "@tome/spine/http";

const registry = "io.modelcontextprotocol.registry/official";
const listing = Type.Object({
	_meta: Type.Object({ [registry]: Type.Object({ status: Type.Literal("active") }) }),
	server: Type.Object({
		name: Type.String({ minLength: 1 }),
		description: Type.String(),
		remotes: Type.Array(
			Type.Object({
				type: Type.String(),
				url: Type.String(),
				headers: Type.Optional(
					Type.Array(Type.Object({ name: Type.String(), isRequired: Type.Optional(Type.Boolean()) })),
				),
			}),
		),
	}),
});

export async function searchDirectory(query: string): Promise<DirectoryApp[]> {
	const catalog = new URL("https://registry.modelcontextprotocol.io/v0.1/servers");
	catalog.search = new URLSearchParams({ search: query, version: "latest", limit: "50" }).toString();
	try {
		const response = await fetch(catalog, { redirect: "error", signal: AbortSignal.timeout(8000) });
		if (!response.ok) {
			cancelStream(response.body);
			throw new Error("Search unavailable");
		}
		const result = readSchema(Type.Object({ servers: Type.Array(Type.Unknown()) }), await response.json());
		const apps = new Map<string, DirectoryApp>();
		for (const row of result.servers) {
			const record = trySchema(listing, row);
			if (!record.success) continue;
			const { name, description, remotes } = record.data.server;
			for (const remote of remotes) {
				if (remote.type !== "streamable-http" || /[{}]/.test(remote.url) || !URL.canParse(remote.url)) continue;
				if (remote.headers?.some((h) => h.isRequired && h.name.toLowerCase() !== "authorization")) continue;
				const url = new URL(remote.url);
				if (url.protocol !== "https:" || url.username || url.password || url.hash) continue;
				if (!apps.has(url.href)) apps.set(url.href, { name, description, url: url.href });
			}
		}
		return [...apps.values()];
	} catch {
		throw new HttpError(502, "The MCP Registry is unavailable. Try again or enter a server address.");
	}
}
