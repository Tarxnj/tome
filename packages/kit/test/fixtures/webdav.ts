import { execFileSync } from "node:child_process";
import { createServer } from "node:https";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";

export async function webdavFixture() {
	const root = await mkdtemp(join(tmpdir(), "tome-dav-test-"));
	execFileSync(
		"openssl",
		[
			"req",
			"-x509",
			"-newkey",
			"rsa:2048",
			"-nodes",
			"-keyout",
			join(root, "key.pem"),
			"-out",
			join(root, "cert.pem"),
			"-days",
			"1",
			"-subj",
			"/CN=localhost",
			"-addext",
			"subjectAltName=IP:127.0.0.1",
		],
		{ stdio: "ignore" },
	);
	const ca = await readFile(join(root, "cert.pem"), "utf8");
	const objects = new Map<string, Buffer>();
	const events: { method: string; name: string; bytes: number }[] = [];
	let fail: { method: string; name?: string } | undefined;
	let respond: { method: string; status: number; data: string } | undefined;
	let ignore: "PUT" | "COPY" | undefined;
	let missReply = false;
	const server = createServer({ key: await readFile(join(root, "key.pem")), cert: ca }, async (req, res) => {
		if (req.headers.authorization !== `Basic ${Buffer.from("fixture:local-password").toString("base64")}`) {
			res.writeHead(401).end();
			return;
		}
		const name = decodeURIComponent(new URL(req.url ?? "/", "https://127.0.0.1").pathname.slice("/backup/".length));
		if (!(req.url ?? "").startsWith("/backup/")) {
			res.writeHead(404).end();
			return;
		}
		const chunks: Buffer[] = [];
		for await (const chunk of req) chunks.push(chunk);
		const body = Buffer.concat(chunks);
		events.push({ method: req.method ?? "", name, bytes: body.length });
		if (fail && fail.method === req.method && (!fail.name || name.includes(fail.name))) {
			fail = undefined;
			req.socket.destroy();
			return;
		}
		if (respond && respond.method === req.method) {
			const { status, data } = respond;
			respond = undefined;
			if (status > 0) res.writeHead(status).end(data);
			return;
		}
		switch (req.method) {
			case "PROPFIND":
				res.writeHead(207, { "content-type": "application/xml" }).end(
					`<d:multistatus xmlns:d="DAV:"><d:response><d:href>/backup/</d:href></d:response>${[...objects.keys()].map((key) => `<d:response><d:href>/backup/${encodeURIComponent(key)}</d:href><d:propstat><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`).join("")}</d:multistatus>`,
				);
				return;
			case "GET": {
				const value = objects.get(name);
				res.writeHead(value ? 200 : 404).end(value);
				return;
			}
			case "PUT":
				if (ignore !== "PUT" && objects.has(name) && req.headers["if-none-match"] === "*") {
					res.writeHead(412).end();
					return;
				}
				objects.set(name, body);
				if (missReply && name.endsWith("-index")) {
					missReply = false;
					req.socket.destroy();
					return;
				}
				res.writeHead(201).end();
				return;
			case "COPY": {
				const to = new URL(String(req.headers.destination)).pathname.slice("/backup/".length);
				if (ignore !== "COPY" && objects.has(to) && req.headers.overwrite === "F") {
					res.writeHead(412).end();
					return;
				}
				const value = objects.get(name);
				if (!value) {
					res.writeHead(404).end();
					return;
				}
				objects.set(to, Buffer.from(value));
				res.writeHead(201).end();
				return;
			}
			case "DELETE":
				objects.delete(name);
				res.writeHead(204).end();
				return;
			default:
				res.writeHead(405).end();
		}
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	const address = server.address();
	if (!address || typeof address === "string") throw new Error("No HTTPS fixture address");
	return {
		url: `https://127.0.0.1:${address.port}/backup/`,
		ca,
		objects,
		events,
		dropPublishReply() {
			missReply = true;
		},
		replyOnce(method: string, status: number, data = "") {
			respond = { method, status, data };
		},
		failNext(method: string, name?: string) {
			fail = { method, ...(name && { name }) };
		},
		ignoreConditions(method: "PUT" | "COPY" = "PUT") {
			ignore = method;
		},
		async close() {
			await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
			await rm(root, { recursive: true, force: true });
		},
	};
}
