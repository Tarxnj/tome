import { randomUUID } from "node:crypto";
import { request } from "node:https";
import { replicaObjectName, type ReplicaObjectStore } from "./store.ts";

function xmlText(value: string) {
	return value.replace(/&(#x[0-9a-f]+|#[0-9]+|amp|lt|gt|quot|apos);/gi, (_, entity: string) => {
		if (entity[0] === "#") {
			const number =
				entity[1]?.toLowerCase() === "x" ? Number.parseInt(entity.slice(2), 16) : Number(entity.slice(1));
			if (!Number.isSafeInteger(number) || number <= 0 || number > 0x10ffff)
				throw new Error("Invalid WebDAV listing");
			return String.fromCodePoint(number);
		}
		switch (entity) {
			case "amp":
				return "&";
			case "lt":
				return "<";
			case "gt":
				return ">";
			case "quot":
				return '"';
			case "apos":
				return "'";
			default:
				throw new Error("Invalid WebDAV listing");
		}
	});
}

/** An authenticated HTTPS WebDAV collection with conditional PUT, COPY and DELETE support. */
export class WebDavReplicaStore implements ReplicaObjectStore {
	readonly #url: URL;
	readonly #authorization: string;
	readonly #ca: string | undefined;
	readonly #timeoutMs: number;
	constructor(options: { url: string; username: string; password: string; ca?: string; timeoutMs?: number }) {
		this.#url = new URL(options.url);
		if (
			this.#url.protocol !== "https:" ||
			this.#url.username ||
			this.#url.password ||
			this.#url.search ||
			this.#url.hash
		)
			throw new Error("Use an HTTPS WebDAV folder URL without embedded credentials, a query or a fragment");
		if (options.username.includes(":")) throw new Error("WebDAV usernames cannot contain a colon");
		if (!this.#url.pathname.endsWith("/")) this.#url.pathname += "/";
		this.#authorization = `Basic ${Buffer.from(`${options.username}:${options.password}`).toString("base64")}`;
		this.#ca = options.ca;
		this.#timeoutMs = options.timeoutMs ?? 120000;
	}
	#object(name?: string) {
		return name === undefined ? this.#url : new URL(replicaObjectName(name), this.#url);
	}
	#request(
		method: "PROPFIND" | "GET" | "PUT" | "COPY" | "DELETE",
		name: string | undefined,
		maxBytes: number | undefined,
		signal?: AbortSignal,
		body?: Uint8Array,
		extra?: Record<string, string>,
	) {
		return new Promise<{ status: number; body: Buffer }>((resolve, reject) => {
			signal?.throwIfAborted();
			const req = request(
				this.#object(name),
				{
					method,
					ca: this.#ca,
					signal,
					headers: {
						authorization: this.#authorization,
						...(body && {
							"content-length": String(body.byteLength),
							"content-type": "application/octet-stream",
						}),
						...extra,
					},
				},
				(res) => {
					const status = res.statusCode ?? 0;
					// Only successful reads carry backup data. Never treat an error page as part of a block.
					if (maxBytes === undefined || status !== (method === "GET" ? 200 : 207)) {
						if (status === 204 || res.headers["content-length"] === "0") res.resume();
						else res.destroy();
						resolve({ status, body: Buffer.alloc(0) });
						return;
					}
					const chunks: Buffer[] = [];
					let bytes = 0;
					res.on("data", (chunk: Buffer) => {
						bytes += chunk.length;
						if (bytes > maxBytes) {
							// A final oversized chunk can be followed by end before request.destroy emits an error.
							reject(new Error("WebDAV response exceeds its size limit"));
							res.destroy();
							return;
						}
						chunks.push(chunk);
					});
					res.once("error", reject);
					res.once("end", () => resolve({ status, body: Buffer.concat(chunks) }));
				},
			);
			req.once("error", reject);
			req.setTimeout(this.#timeoutMs, () => req.destroy(new Error("The WebDAV backup request timed out")));
			req.end(body);
		});
	}
	#failure(status: number) {
		return new Error(
			status === 401 || status === 403
				? "WebDAV sign-in failed. Check the backup account credentials."
				: `WebDAV backup request failed (${status}).`,
		);
	}
	async list(signal?: AbortSignal) {
		const response = await this.#request(
			"PROPFIND",
			undefined,
			16 * 1024 * 1024,
			signal,
			Buffer.from('<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/></d:prop></d:propfind>'),
			{ depth: "1", "content-type": "application/xml" },
		);
		if (response.status !== 207) throw this.#failure(response.status);
		const xml = response.body.toString("utf8");
		const tag = /<((?:[\w.-]+:)?multistatus)(?=[\s>])/.exec(xml)?.[1];
		if (!tag || /<!DOCTYPE|<!ENTITY/i.test(xml) || /<\/([^<>\s]+)\s*>\s*$/.exec(xml)?.[1] !== tag)
			throw new Error("Invalid WebDAV listing");
		const names = new Set<string>();
		for (const match of xml.matchAll(/<(?:[\w.-]+:)?href\b[^<>]*>([^<]*)<\/(?:[\w.-]+:)?href\s*>/g)) {
			const href = match[1]?.trim();
			if (!href) throw new Error("Empty path in WebDAV listing");
			const url = new URL(xmlText(href), this.#url);
			if (url.origin === this.#url.origin && url.pathname === this.#url.pathname.slice(0, -1)) continue;
			if (url.origin !== this.#url.origin || !url.pathname.startsWith(this.#url.pathname))
				throw new Error("The WebDAV listing escaped the backup folder");
			const name = decodeURIComponent(url.pathname.slice(this.#url.pathname.length));
			if (name && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,199}$/.test(name)) names.add(name);
		}
		return [...names];
	}
	async read(name: string, maxBytes: number, signal?: AbortSignal) {
		if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) throw new RangeError("Invalid WebDAV size limit");
		const response = await this.#request("GET", name, maxBytes, signal);
		if (response.status === 404) return;
		if (response.status !== 200) throw this.#failure(response.status);
		return response.body;
	}
	async create(name: string, body: Uint8Array, signal?: AbortSignal) {
		const response = await this.#request("PUT", name, undefined, signal, body, { "if-none-match": "*" });
		if (response.status === 412) return false;
		if (response.status !== 201 && response.status !== 204 && response.status !== 200)
			throw this.#failure(response.status);
		return true;
	}
	async copy(from: string, to: string, signal?: AbortSignal) {
		const response = await this.#request("COPY", from, undefined, signal, undefined, {
			destination: this.#object(to).href,
			overwrite: "F",
		});
		if (response.status === 412) return false;
		if (response.status !== 201 && response.status !== 204) throw this.#failure(response.status);
		return true;
	}
	async remove(name: string, signal?: AbortSignal) {
		const response = await this.#request("DELETE", name, undefined, signal);
		if (response.status !== 200 && response.status !== 204 && response.status !== 404)
			throw this.#failure(response.status);
	}
	/** Check create-only writes, server-side copies and cleanup in the configured collection. */
	async check(signal?: AbortSignal) {
		await this.list(signal);
		const name = `probe-${randomUUID()}`;
		const putError = "This WebDAV server must support atomic conditional PUT without replacing existing files";
		if (!(await this.create(name, Buffer.from("first"), signal))) throw new Error(putError);
		try {
			if (
				(await this.create(name, Buffer.from("second"), signal)) ||
				(await this.read(name, 64, signal))?.toString() !== "first"
			)
				throw new Error(putError);
			const copy = `${name}-copy`;
			const copyError = "This WebDAV server must support COPY without replacing existing files";
			if (!(await this.copy(name, copy, signal))) throw new Error(copyError);
			try {
				if ((await this.copy(name, copy, signal)) || (await this.read(copy, 64, signal))?.toString() !== "first")
					throw new Error(copyError);
			} finally {
				await this.remove(copy, signal);
			}
		} finally {
			await this.remove(name, signal);
		}
	}
}
