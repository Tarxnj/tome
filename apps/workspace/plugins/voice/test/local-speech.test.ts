import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, expect, vi } from "vitest";
import { createTomeServer } from "../../../src/http/http-server.js";

it("sends authenticated speech over stdin, limits input and returns playable WAV lengths", async () => {
	const dataDir = await mkdtemp(join(tmpdir(), "tome-speak-"));
	const program = join(dataDir, "test speaker.cjs");
	await writeFile(
		program,
		`#!/usr/bin/env node
	const text=require("node:fs").readFileSync(0,"utf8");
	if (text==="missing") process.exit(1);
	if(text==="invalid") { console.log("invalid");process.exit(0); }
	if(process.argv.length!==4 || text!=="Hello!")process.exit(2);
	const wav=Buffer.alloc(144);
	wav.write("RIFF");wav.write("WAVE",8);wav.write("data",36);
	process.stdout.write(wav);`,
		{ mode: 0o700 },
	);
	vi.stubEnv("TOME_ESPEAK_CLI", program);
	let app: Awaited<ReturnType<typeof createTomeServer>> | undefined;
	try {
		app = await createTomeServer({ dataDir, port: 0, webDistDir: null });
		const headers = { "x-tome-token": app.token };
		const url = `${app.url}/api/voice/speak`;
		const say = (body: string, type = "text/plain") =>
			fetch(url, { method: "POST", body, headers: { ...headers, "content-type": type } });
		expect((await fetch(url, { method: "POST", body: "Hello!" })).status).toBe(401);
		expect(await (await fetch(`${app.url}/api/voice`, { headers })).json()).toMatchObject({ hostPlayback: true });
		expect((await say("text", "application/json")).status).toBe(415);
		expect((await say("  ")).status).toBe(400);
		expect((await say("x".repeat(3001))).status).toBe(400);
		expect((await say("invalid")).status).toBe(502);
		const failed = await say("missing");
		expect(failed.status).toBe(502);
		expect(await failed.text()).not.toContain(dataDir);
		const speech = await say("Hello!");
		expect(speech.headers.get("content-type")).toBe("audio/wav");
		expect(speech.headers.get("cache-control")).toBe("no-store");
		const wav = Buffer.from(await speech.arrayBuffer());
		expect(wav.readUInt32LE(4)).toBe(136);
		expect(wav.readUInt32LE(40)).toBe(100);
	} finally {
		vi.unstubAllEnvs();
		await app?.close();
		await rm(dataDir, { recursive: true, force: true });
	}
});
