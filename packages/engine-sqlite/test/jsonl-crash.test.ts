import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

it("SIGKILL preserves shared engine/store accepted signals and pending continuation dispatch", async () => {
	const dir = mkdtempSync(join(tmpdir(), "tome-jsonl-app-crash-"));
	const path = join(dir, "app.jsonl");
	const fixture = fileURLToPath(new URL("./fixtures/jsonl-app-crash.mjs", import.meta.url));
	const child = spawn(process.execPath, [fixture, "produce", path], { stdio: ["ignore", "pipe", "pipe"] });
	let errors = "";
	child.stderr.on("data", (chunk) => {
		errors += chunk;
	});
	let output = "";
	let accepted = false;
	child.stdout.on("data", (chunk) => {
		output += chunk;
		if (!accepted && output.includes("ACCEPTED")) {
			accepted = true;
			child.kill("SIGKILL");
		}
	});
	try {
		const [, signal] = await once(child, "close");
		expect(accepted, errors || "Fixture exited before acceptance").toBe(true);
		expect(signal, errors).toBe("SIGKILL");
		const recovered = spawnSync(process.execPath, [fixture, "recover", path], { encoding: "utf8", timeout: 15_000 });
		expect(recovered.status, recovered.stderr).toBe(0);
		expect(JSON.parse(recovered.stdout)).toMatchObject({
			recovered: true,
			acceptedEngineSignal: true,
			acceptedStoreSignal: true,
			idempotentStart: true,
		});
	} finally {
		child.kill("SIGKILL");
		rmSync(dir, { recursive: true, force: true });
	}
});
