import { Type } from "typebox";
import { readSchema } from "@tome/shared";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fork } from "node:child_process";
import { expect, it } from "vitest";
import { createTomeServer } from "../../src/http/http-server.js";

it.skipIf(process.platform === "win32")(
	"shares the saved project draft and keeps line comments private across a host process restart",
	async () => {
		const dataDir = await mkdtemp(join(tmpdir(), "tome-export-"));
		const origin = "https://review.example";
		const child = fork(new URL("./fixtures/project-export.mjs", import.meta.url), [dataDir, origin], {
			execArgv: ["--import", "tsx"],
			stdio: ["ignore", "ignore", "inherit", "ipc"],
			// The child starts a host, runs a turn and opens two separate Chromium sessions.
			timeout: 45_000,
		});
		const exited = once(child, "exit");
		try {
			const [message] = await Promise.race([
				once(child, "message"),
				exited.then(() => {
					throw new Error("Draft host exited without a result");
				}),
			]);
			expect(await exited).toEqual([0, null]);
			expect(message).toMatchObject({
				repository: { files: [{ path: "report.html" }] },
				grant: 200,
				unavailable: 404,
			});
			const result = readSchema(
				Type.Object({
					chat: Type.String(),
					port: Type.Integer({ minimum: 1, maximum: 65535 }),
					folder: Type.String(),
					reviewPath: Type.String(),
					link: Type.String(),
					file: Type.String(),
				}),
				message,
			);
			await expect(fetch(`http://127.0.0.1:${result.port}`)).rejects.toThrow();
			await writeFile(join(result.folder, "report.html"), "Private revision");
			const host = await createTomeServer({
				dataDir,
				port: 0,
				devMode: true,
				phone: { port: 0, origin, sharing: true },
			});
			try {
				const oldPreview = await fetch(`${host.url}/api/channels/${result.chat}/preview/app`, {
					headers: { "x-tome-token": host.token },
				});
				expect(oldPreview.status).toBe(404);
				const link = new URL(result.link);
				const root = `http://127.0.0.1:${host.phonePort}/api${link.pathname}`;
				const session = await fetch(`${root}/join`, {
					method: "POST",
					headers: { origin },
					body: JSON.stringify({ token: link.hash.slice(1) }),
				});
				const cookie = session.headers.get("set-cookie")?.split(";")[0];
				if (!cookie) throw new Error("Missing guest session after restart");
				const download = await fetch(`${root}/files/${result.file}`, { headers: { origin, cookie } });
				expect(download.status).toBe(200);
				expect(await download.text()).toBe("<h1>Shared draft</h1>");
				const guest = await fetch(`http://127.0.0.1:${host.phonePort}${result.reviewPath}`, {
					headers: { origin, cookie },
				});
				expect(guest.status).toBe(401);
				const review = await fetch(host.url + result.reviewPath, { headers: { "x-tome-token": host.token } });
				expect(await review.json()).toMatchObject({
					patch: expect.stringContaining("+<h1>Shared draft</h1>"),
					threads: [{ posts: [{ body: "Private review note" }] }],
				});
			} finally {
				await host.close();
			}
		} finally {
			if (child.exitCode === null && child.signalCode === null) child.kill();
			await exited;
			await rm(dataDir, { recursive: true, force: true });
		}
	},
	60_000,
);
