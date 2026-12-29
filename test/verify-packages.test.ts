import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, onTestFinished, test } from "vitest";
import { releaseChecksums } from "../scripts/release-checksums.ts";
import { expectPresent } from "./expect-present.ts";

test("verification rejects a changed bundle before starting npm", () => {
	const dir = mkdtempSync(join(tmpdir(), "tome-package-check-"));
	onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
	const bundle = join(dir, "bundle");
	const files = new Map([
		["package.json", '{"name":"toolkit","version":"1.0.0"}'],
		["package-lock.json", '{"lockfileVersion":3,"packages":{}}'],
		["release.json", '{"version":"1.0.0"}'],
		["scripts/run-examples.mjs", "export {};"],
		["examples/app.ts", "export {};"],
		["packages/kit.tgz", "archive"],
		["LICENSE", "license"],
		["THIRD_PARTY_NOTICES.txt", "notices"],
		["README.md", "guide"],
	]);
	const sums = [];
	for (const [file, content] of files) {
		mkdirSync(dirname(join(bundle, file)), { recursive: true });
		writeFileSync(join(bundle, file), content);
		sums.push(`${createHash("sha256").update(content).digest("hex")}  ${file}`);
	}
	expect(releaseChecksums(bundle)).toEqual(sums.sort());
	writeFileSync(join(bundle, "SHA256SUMS"), `${sums.join("\n")}\n`);
	const npm = join(dir, "npm.mjs");
	writeFileSync(npm, 'console.error("npm started"); process.exitCode = 1;');
	const verify = () =>
		spawnSync(process.execPath, [fileURLToPath(new URL("../scripts/verify-packages.mjs", import.meta.url)), bundle], {
			cwd: dir,
			env: { npm_execpath: npm, TMPDIR: dir, TMP: dir, TEMP: dir },
			encoding: "utf8",
			timeout: 10000,
		});
	expect(verify().stderr).toContain("npm started");
	for (const file of ["scripts/run-examples.mjs", "packages/kit.tgz", "package-lock.json"]) {
		const original = expectPresent(files.get(file));
		writeFileSync(join(bundle, file), `${original}\n`);
		const result = verify();
		expect(result.status).toBe(1);
		expect(result.stderr).not.toContain("npm started");
		expect(result.stderr).toContain("Release checksum mismatch");
		writeFileSync(join(bundle, file), original);
	}
});
