import { expectPresent } from "../../../test/expect-present.ts";
import { fileURLToPath } from "node:url";
import { defineEngineFactory } from "@tome/core/engine";
import { buildSync } from "esbuild";
import { expect, test } from "vitest";

test("defining a factory validates its name and defers opening the engine until create", async () => {
	const opened: string[] = [];
	const create = async (path: string) => {
		opened.push(path);
		throw new Error("Database unavailable");
	};
	expect(() => defineEngineFactory({ name: "  ", create })).toThrow(/name/);
	expect(() => Reflect.apply(defineEngineFactory, undefined, [{ name: "invalid" }])).toThrow(/create/);
	const factory = defineEngineFactory({ name: "local", create });
	expect(Object.isFrozen(factory)).toBe(true);
	expect(opened).toEqual([]);
	await expect(factory.create("work.sqlite")).rejects.toThrow("Database unavailable");
	expect(opened).toEqual(["work.sqlite"]);
});

test("accepts a class factory and preserves the receiver of its create method", () => {
	class OfflineFactory {
		readonly name = "offline";
		readonly #reason = "Storage offline";
		create(): never {
			throw new Error(this.#reason);
		}
	}
	const factory = defineEngineFactory(new OfflineFactory());
	expect(() => factory.create()).toThrow("Storage offline");
});

test("the public engine contract bundles without host or external runtime imports", () => {
	const result = buildSync({
		entryPoints: [fileURLToPath(new URL("../src/engine/index.ts", import.meta.url))],
		bundle: true,
		platform: "neutral",
		format: "esm",
		write: false,
		metafile: true,
	});
	expect(result.errors).toEqual([]);
	expect(result.warnings).toEqual([]);
	for (const [input, metadata] of Object.entries(result.metafile.inputs)) {
		expect(input.replaceAll("\\", "/")).toMatch(/packages\/core\/src\/engine\/.*\.ts$/);
		expect(metadata.imports.every((value) => !value.external)).toBe(true);
	}
	const code = new TextDecoder().decode(expectPresent(result.outputFiles[0]).contents);
	expect(code).not.toMatch(/node:|\brequire\s*\(/);
});
