import { defineExtension } from "@tome/agent";
import { createBashTool } from "./shell.ts";
import { createEditTool } from "./edit.ts";
import { createReadTool, type ReadToolOptions } from "./read.ts";
import { createFindTool, createGrepTool, createLsTool } from "./file-search.ts";
import { createWriteTool } from "./write.ts";

export {
	createBashTool,
	createPowerShellTool,
	type BashExecution,
	type BashPrepare,
	type BashToolInput,
	type BashToolOptions,
	type PowerShellToolInput,
	type PowerShellToolOptions,
} from "./shell.ts";
export { createEditTool, type EditToolDetails, type EditToolInput } from "./edit.ts";
export { createReadTool, type ReadToolDetails, type ReadToolInput, type ReadToolOptions } from "./read.ts";
export { createWriteTool, type WriteToolInput } from "./write.ts";
export {
	DEFAULT_IMAGE_LIMITS,
	type ImageLimits,
	type ImageProcessor,
	imageLimits,
	type PreparedImage,
} from "@tome/images";

export {
	createFindTool,
	createGrepTool,
	createLsTool,
	type FindToolInput,
	type GrepToolInput,
	type LsToolInput,
} from "./file-search.ts";
export type { FileToolOptions } from "./tool-paths.ts";

export function createReadOnlyTools(options: ReadToolOptions = {}) {
	return defineExtension({
		name: "read-only-tools",
		tools: [createReadTool(options), createLsTool(options), createFindTool(options), createGrepTool(options)],
	});
}
export const ReadOnlyTools = createReadOnlyTools();

export function createCodingTools(options: Omit<ReadToolOptions, "resolvePath"> = {}) {
	return defineExtension({
		name: "coding-tools",
		tools: [createReadTool(options), createWriteTool(), createEditTool(), createBashTool(options)],
	});
}
export const CodingTools = createCodingTools();
