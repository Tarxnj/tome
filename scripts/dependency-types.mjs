import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

// Check the complete upstream declarations, correcting only the two WASM bindings.
// Keep generated types out of node_modules, package tarballs and runtime resolution.
const images = createRequire(new URL("../packages/images/package.json", import.meta.url));
const codeMode = createRequire(new URL("../packages/codemode/package.json", import.meta.url));
const output = new URL("../dist/dependency-types/", import.meta.url);
mkdirSync(output, { recursive: true });

function correct(path, target, match, replacement, expected) {
	const source = readFileSync(path, "utf8");
	if (Array.from(source.matchAll(match)).length !== expected)
		throw new Error(`Review the declaration fix in scripts/dependency-types.mjs for ${path}`);
	writeFileSync(new URL(target, output), source.replace(match, replacement));
}

// WASM multi-value exports return arrays of numeric pointers and lengths.
correct(images.resolve("@silvia-odwyer/photon/photon_rs.d.ts"), "photon.d.ts", /=> Array;/g, "=> number[];", 8);

// JSException overrides the optional native stack with an accessor that may
// explicitly return undefined. Preserve the real accessor type and Error members.
const vm = dirname(codeMode.resolve("quickjs-wasi"));
const declarations = new URL("quickjs/", output);
mkdirSync(declarations, { recursive: true });
for (const name of ["checkpoint.d.ts", "extensions.d.ts", "wasi-shim.d.ts"])
	copyFileSync(join(vm, name), new URL(name, declarations));
correct(
	join(vm, "index.d.ts"),
	"quickjs/index.d.ts",
	/export declare class JSException extends Error/g,
	'declare const ExceptionBase: new (message?: string) => Omit<Error, "stack">;\nexport declare class JSException extends ExceptionBase',
	1,
);
