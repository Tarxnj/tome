import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const appRoot = fileURLToPath(new URL(import.meta.url.endsWith(".ts") ? "../" : "../../../", import.meta.url));
export const appVersion: string = JSON.parse(readFileSync(join(appRoot, "package.json"), "utf8")).version;
