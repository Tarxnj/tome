import type { FileSystem } from "./filesystem.ts";
import type { Shell } from "./shell.ts";

export * from "./filesystem.ts";
export * from "./result.ts";
export * from "./shell.ts";

export interface ExecutionEnv extends FileSystem, Shell {}
export { rangeDecoder, startsWithBom, StreamDecoder } from "./text-decoder.ts";
export { LineScanner } from "./line-scanner.ts";
