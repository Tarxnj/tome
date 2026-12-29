import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { vi } from "vitest";

/** Run the real command and edit the checkout before the host sees the result. */
export async function changeDuringGit(flag: string, file: string, content: string, run: () => Promise<void>) {
	const bin = await mkdtemp(join(tmpdir(), "review-git-"));
	try {
		await writeFile(
			join(bin, "git"),
			`#!${process.execPath}
const {spawnSync}=require("node:child_process");
const args=process.argv.slice(2);
const result=spawnSync("git",args,{stdio:"inherit",env:{...process.env,PATH:${JSON.stringify(process.env.PATH)}}});
if(args.includes(${JSON.stringify(flag)})) require("node:fs").writeFileSync(${JSON.stringify(file)},${JSON.stringify(content)});
process.exit(result.status ?? 1);
`,
			{ mode: 0o700 },
		);
		vi.stubEnv("PATH", bin);
		await run();
	} finally {
		vi.unstubAllEnvs();
		await rm(bin, { recursive: true, force: true });
	}
}
