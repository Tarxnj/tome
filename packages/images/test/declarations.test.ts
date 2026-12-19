import { execFile } from "node:child_process";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, test } from "vitest";

test("compiled tools and image declarations support strict consumers without suppressing declaration errors", async () => {
	const directory = await mkdtemp(join(tmpdir(), "tome-strict-images-"));
	const compiler = fileURLToPath(new URL("../../../node_modules/typescript/bin/tsc", import.meta.url));
	const compile = (...args: string[]) =>
		promisify(execFile)(process.execPath, [compiler, "-p", directory, ...args], { timeout: 15_000 });
	try {
		await symlink(
			fileURLToPath(new URL("../../../node_modules", import.meta.url)),
			join(directory, "node_modules"),
			process.platform === "win32" ? "junction" : "dir",
		);
		await writeFile(
			join(directory, "tsconfig.json"),
			JSON.stringify({
				compilerOptions: {
					target: "ES2024",
					module: "NodeNext",
					strict: true,
					skipLibCheck: false,
					noEmit: true,
				},
				include: ["*.mts", "*.d.ts"],
			}),
		);
		await writeFile(
			join(directory, "consumer.mts"),
			`import { CodingTools, createFitImagesExtension } from "@tome/tools";
import { createPhotonImages, type ImageProcessor } from "@tome/images";
const fromBytes: ImageProcessor = createPhotonImages(new Uint8Array());
const fromBuffer: ImageProcessor = createPhotonImages(new ArrayBuffer(0));
const fromView: ImageProcessor = createPhotonImages(new DataView(new ArrayBuffer(0)));
const module = new WebAssembly.Module(new Uint8Array());
const fromModule: ImageProcessor = createPhotonImages(module);
createFitImagesExtension(fromBytes);
void [CodingTools, fromBuffer, fromView, fromModule];
`,
		);
		await expect(compile()).resolves.toMatchObject({ stdout: "", stderr: "" });
		await writeFile(
			join(directory, "consumer.mts"),
			`import { createPhotonImages } from "@tome/images";
createPhotonImages(Buffer.from([0, 97, 115, 109]));
`,
		);
		await expect(compile("--lib", "ES2024", "--types", "node")).resolves.toMatchObject({ stdout: "", stderr: "" });
		await writeFile(join(directory, "broken.d.ts"), "export const value: MissingConsumerType;\n");
		await expect(compile()).rejects.toMatchObject({ stdout: expect.stringContaining("MissingConsumerType") });
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});
