import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const examplesDir = path.join(root, "examples");
const files = readdirSync(examplesDir)
	.filter((name) => name.endsWith(".ts") && !name.endsWith(".d.ts"))
	.sort();

const extraArgs = new Map([["http-sse-server.ts", ["--smoke"]]]);
const failures = [];
const env = { ...process.env };
delete env.ANTHROPIC_API_KEY;

for (const file of files) {
	const args = [...process.execArgv, path.join(examplesDir, file), ...(extraArgs.get(file) ?? [])];
	const started = Date.now();
	const result = spawnSync(process.execPath, args, {
		cwd: root,
		env,
		encoding: "utf8",
		timeout: 30_000,
	});
	const elapsed = Date.now() - started;
	if (result.error || result.signal !== null || result.status !== 0) {
		failures.push({
			file,
			status: result.status,
			signal: result.signal,
			error: result.error?.message,
			stderr: result.stderr,
			stdout: result.stdout,
		});
		const detail = result.signal ? `signal=${result.signal}` : `status=${result.status}`;
		console.error(`FAIL ${file} (${detail}, ${elapsed}ms)`);
		if (result.error) console.error(result.error.message);
		if (result.stdout) console.error(result.stdout.trim());
		if (result.stderr) console.error(result.stderr.trim());
	} else {
		console.log(`PASS ${file} (${elapsed}ms)`);
	}
}

if (failures.length > 0) {
	throw new Error(`${failures.length} of ${files.length} examples failed.`);
}
console.log(`All ${files.length} examples passed.`);
