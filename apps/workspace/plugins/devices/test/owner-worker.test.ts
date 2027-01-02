import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, it, onTestFinished } from "vitest";
import { Type } from "typebox";
import { PairedDeviceSchema, readSchema } from "@tome/shared";
import { OwnerProcess, type OwnerRequest } from "../server/owner-process.js";

async function worker(failShutdown = false) {
	const home = await mkdtemp(join(tmpdir(), "tome-owner-worker-"));
	const { NODE_OPTIONS, TOME_TEST_COVERAGE, PATH } = process.env;
	const args = ["--import", import.meta.resolve("tsx")];
	if (failShutdown) {
		const database = new URL("../../../src/storage/database.ts", import.meta.url);
		const setup = `import { TomeDb } from "${database}";
const close = TomeDb.prototype.close;
TomeDb.prototype.close = async function () {
	await close.call(this);
	throw new Error("private database details");
};`;
		args.push("--import", `data:text/javascript,${encodeURIComponent(setup)}`);
	}
	const child = fork(new URL("../server/owner-worker.ts", import.meta.url), [], {
		cwd: home,
		env: { HOME: home, USERPROFILE: home, NODE_OPTIONS, TOME_TEST_COVERAGE, PATH },
		execArgv: args,
		serialization: "advanced",
		stdio: ["ignore", "ignore", "pipe", "ipc"],
	});
	const exited = once(child, "exit");
	let stderr = "";
	child.stderr?.setEncoding("utf8").on("data", (chunk) => {
		stderr += chunk;
	});
	onTestFinished(async () => {
		if (child.exitCode === null && !child.signalCode) child.kill("SIGKILL");
		await exited;
		await rm(home, { recursive: true, force: true });
	});
	let seq = 0;
	async function call(command: OwnerRequest["command"]): Promise<unknown> {
		const id = ++seq;
		const message = once(child, "message", { signal: AbortSignal.timeout(20_000) });
		child.send({ command, seq: id } satisfies OwnerRequest);
		const [reply] = await message;
		expect(reply).toMatchObject({ seq: id });
		return reply;
	}
	return { call, child, exited, errors: () => stderr };
}

it("opens once, lists only active sessions and closes cleanly on a direct owner command", async () => {
	const { call, exited } = await worker();
	const open = {
		op: "open",
		account: { name: "Dana", id: randomUUID(), route: randomUUID() },
		origin: "https://team.test",
		options: {},
		proof: randomUUID(),
	} satisfies OwnerRequest["command"];
	expect(await call({ op: "login", name: "First" })).toMatchObject({ ok: false });
	expect(await call({ op: "idle" })).toMatchObject({ ok: false });
	const { value: port } = readSchema(Type.Object({ ok: Type.Literal(true), value: Type.Integer() }), await call(open));
	expect(await call({ op: "idle" })).toMatchObject({ ok: true, value: true });
	expect(await call(open)).toMatchObject({ ok: false });
	const { value: cookie } = readSchema(
		Type.Object({ ok: Type.Literal(true), value: Type.String() }),
		await call({ op: "login", name: "Browser" }),
	);
	const sessionCookie = cookie.split(";")[0] ?? "";
	expect(sessionCookie).toContain(`${open.account.route}.`);
	const bootstrap = async (cookie: string) => {
		const res = await fetch(`http://127.0.0.1:${port}/api/bootstrap`, {
			headers: { origin: open.origin, cookie, "x-tome-owner-proxy": open.proof },
		});
		await res.body?.cancel();
		return res.status;
	};
	expect(await bootstrap(sessionCookie)).toBe(200);
	const {
		value: [session],
	} = readSchema(
		Type.Object({ ok: Type.Literal(true), value: Type.Tuple([PairedDeviceSchema]) }),
		await call({ op: "sessions" }),
	);
	expect(session.name).toBe("Browser");
	expect(await call({ op: "revoke", session: session.id })).toMatchObject({ ok: true });
	expect(await call({ op: "sessions" })).toMatchObject({ ok: true, value: [] });
	expect(await bootstrap(sessionCookie)).toBe(401);
	expect(await call({ op: "close" })).toMatchObject({ ok: true });
	expect(await exited).toEqual([0, null]);
});

it("releases a failed owner host when the parent disconnects", async () => {
	const { call, child, exited } = await worker();
	expect(
		await call({
			op: "open",
			options: {},
			account: { id: randomUUID(), name: "Dana", route: randomUUID() },
			origin: "https://team.test/unexpected",
			proof: randomUUID(),
		}),
	).toMatchObject({ ok: false });
	child.disconnect();
	expect(await exited).toEqual([0, null]);
});

it("reports a shutdown failure to the host without logging private workspace details", async () => {
	const { call, exited, errors } = await worker(true);
	expect(
		await call({
			op: "open",
			options: {},
			account: { id: randomUUID(), name: "Dana", route: randomUUID() },
			origin: "https://team.test",
			proof: randomUUID(),
		}),
	).toMatchObject({ ok: true });
	expect(await call({ op: "close" })).toMatchObject({ ok: false });
	expect(await exited).toEqual([1, null]);
	expect(errors()).toContain("The owner workspace did not shut down cleanly.");
	expect(errors()).not.toContain("private database details");
});

it("requires a dedicated directory for each owner's workspace", async () => {
	const home = await realpath(await mkdtemp(join(tmpdir(), "tome-owner-root-")));
	const other = await mkdtemp(join(tmpdir(), "tome-owner-other-"));
	try {
		await symlink(other, join(home, "workspace-owners"), process.platform === "win32" ? "junction" : "dir");
		const account = { id: randomUUID(), name: "Dana", route: randomUUID() };
		expect(() => new OwnerProcess(home, account, "https://team.test", {})).toThrow("Invalid owner directory");
	} finally {
		await rm(home, { recursive: true, force: true });
		await rm(other, { recursive: true, force: true });
	}
});
