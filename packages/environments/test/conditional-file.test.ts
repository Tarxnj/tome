import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { chmod, link, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as ctx } from "@tome/kit/context";
import { expect, it, onTestFinished } from "vitest";
import { expectPresent } from "../../../test/expect-present.ts";
import { getOrThrow } from "../src/execution-env.ts";
import { NodeExecutionEnv } from "../src/node/local-environment.ts";
import { connectEnvironment } from "../src/node/ssh-environment.ts";

const target = `${process.platform}-${process.arch === "x64" ? "amd64" : process.arch}`;
const binary = fileURLToPath(new URL(`../dist/native/tome-worker-${target}`, import.meta.url));
const variants = ["node"];
if (["darwin", "linux"].includes(process.platform) && existsSync(binary)) variants.push("native", "mixed");
it.skipIf(process.platform === "win32").each(variants)(
	"serializes competing conditional replacements across separate %s worker connections",
	async (worker) => {
		const cwd = await realpath(await mkdtemp(join(tmpdir(), "tome-edit-")));
		const entry = fileURLToPath(new URL("../src/node/ssh-worker.ts", import.meta.url));
		const open = (native: boolean) =>
			connectEnvironment({
				cwd,
				id: "studio",
				start: () => (native ? spawn(binary) : spawn(process.execPath, ["--conditions=source", entry])),
			});
		const a = open(worker === "native"),
			b = open(worker !== "node");
		onTestFinished(async () => {
			await Promise.all([a.cleanup(), b.cleanup()]);
			await rm(cwd, { recursive: true, force: true });
		});
		const file = join(cwd, "note");
		const info = async (connection = a) => {
			const reader = getOrThrow(await connection.openBinaryReader(file, { noFollow: true }, ctx));
			try {
				return getOrThrow(await reader.info(ctx));
			} finally {
				await reader.close(ctx);
			}
		};
		await writeFile(file, "abc");
		await chmod(file, 0o750);
		const plain = getOrThrow(await a.openBinaryReader(file, undefined, ctx));
		expect(getOrThrow(await plain.info(ctx)).replaceRevision).toBeUndefined();
		await plain.close(ctx);
		const revision = expectPresent((await info()).replaceRevision);
		const expected = { revision, sha256: createHash("sha256").update("abc").digest("hex") };
		const left = expectPresent(a.replaceFile);
		const right = expectPresent(b.replaceFile);
		expect(getOrThrow(await left(file, { ...expected, sha256: "0".repeat(64) }, "collision", ctx))).toBe(false);
		expect(await left(file, { ...expected, revision: "stale" }, "invalid", ctx)).toMatchObject({
			ok: false,
			error: { code: "invalid" },
		});
		await symlink(cwd, join(cwd, "alias"));
		expect(await left("alias/note", expected, "through link", ctx)).toMatchObject({ ok: false });
		expect(await readFile(file, "utf8")).toBe("abc");
		const second = { ...expected, revision: expectPresent((await info(b)).replaceRevision) };
		const outcomes = await Promise.all([left(file, expected, "one", ctx), right(file, second, "two", ctx)]);
		expect(outcomes.map((result) => getOrThrow(result)).sort()).toEqual([false, true]);
		const winner = getOrThrow(expectPresent(outcomes[0])) ? "one" : "two";
		expect(await readFile(file, "utf8")).toBe(winner);
		expect((await stat(file)).mode & 0o777).toBe(0o750);
		await writeFile(file, "abc");
		expect(getOrThrow(await left(file, expected, "unchanged text, new inode", ctx))).toBe(false);
		const active = { ...expected, revision: expectPresent((await info()).replaceRevision) };
		await chmod(file, 0o400);
		expect((await info()).replaceRevision).toBeUndefined();
		expect(await left(file, active, "read only", ctx)).toMatchObject({
			ok: false,
			error: { code: "permission_denied" },
		});
		await chmod(file, 0o600);
		await link(file, join(cwd, "other"));
		expect((await info()).replaceRevision).toBeUndefined();
		expect(await left(file, active, "linked", ctx)).toMatchObject({
			ok: false,
			error: { code: "permission_denied" },
		});
		await symlink(file, join(cwd, "ref"));
		expect(await left("ref", active, "ref", ctx)).toMatchObject({ ok: false });
		expect(await readFile(file, "utf8")).toBe("abc");
	},
);

it.skipIf(process.platform === "win32")(
	"never replays a save when the worker disconnects before writing or while acknowledging a committed edit",
	async () => {
		const cwd = await realpath(await mkdtemp(join(tmpdir(), "tome-disconnect-")));
		const entry = new URL("../src/node/ssh-worker.ts", import.meta.url);
		const file = join(cwd, "note");
		let starts = 0;
		const remote = connectEnvironment({
			cwd,
			id: "studio",
			start() {
				starts++;
				if (starts === 1) return spawn(process.execPath, ["-e", 'process.stdin.once("data",()=>process.exit())']);
				if (starts === 2)
					return spawn(process.execPath, [
						"--conditions=source",
						"--input-type=module",
						"-e",
						"process.stdout.write=()=>process.exit(); await import(process.argv[1])",
						entry.href,
					]);
				return spawn(process.execPath, ["--conditions=source", fileURLToPath(entry)]);
			},
		});
		onTestFinished(async () => {
			await remote.cleanup();
			await rm(cwd, { recursive: true, force: true });
		});
		await writeFile(file, "before");
		const local = new NodeExecutionEnv({ cwd });
		const reader = getOrThrow(await local.openBinaryReader(file, { noFollow: true }, ctx));
		const info = await reader.info(ctx);
		await reader.close(ctx);
		const expected = {
			revision: expectPresent(getOrThrow(info).replaceRevision),
			sha256: createHash("sha256").update("before").digest("hex"),
		};
		const save = expectPresent(remote.replaceFile);
		for (const [index, text] of ["before", "after"].entries()) {
			expect(await save(file, expected, "after", ctx)).toMatchObject({ ok: false, error: { code: "unknown" } });
			expect(starts).toBe(index + 1);
			expect(await readFile(file, "utf8")).toBe(text);
		}
		expect(getOrThrow(await save(file, expected, "replay", ctx))).toBe(false);
		expect(await readFile(file, "utf8")).toBe("after");
	},
);
