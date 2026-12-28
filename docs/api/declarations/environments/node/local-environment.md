# packages/environments/src/node/local-environment.ts

[API index](../../../README.md)

Source: [`packages/environments/src/node/local-environment.ts`](../../../../../packages/environments/src/node/local-environment.ts).

## Symbol `NodeExecutionEnv`

Kind: class.

[Source declaration](../../../../../packages/environments/src/node/local-environment.ts#L53).

```ts
export declare class NodeExecutionEnv implements ExecutionEnv {
	readonly id: string;
	cwd: string;
	constructor(options: {
		cwd: string;
		caseSensitivePaths?: boolean;
		shellPath?: string;
		shellEnv?: Record<string, string | undefined>;
		watch?: NodeWatchOptions;
	});
	absolutePath(path: string, _context: Context): Promise<Result<string, FileError>>;
	joinPath(parts: string[], _context: Context): Promise<Result<string, FileError>>;
	pathCaseSensitive(_path: string, _context: Context): Promise<Result<boolean, FileError>>;
	readTextFile(path: string, context: Context): Promise<Result<string, FileError>>;
	readBinaryFile(path: string, context: Context): Promise<Result<Uint8Array, FileError>>;
	openTextLineReader(path: string, context: Context): Promise<Result<TextLineReader, FileError>>;
	readTextLines(path: string, options: {
		maxLines?: number;
	} | undefined, context: Context): Promise<Result<string[], FileError>>;
	openBinaryReader(path: string, options: {
		noFollow?: boolean;
	} | undefined, context: Context): Promise<Result<BinaryReader, FileError>>;
	writeFile(path: string, content: string | Uint8Array, context: Context): Promise<Result<void, FileError>>;
	appendFile(path: string, content: string | Uint8Array, context: Context): Promise<Result<void, FileError>>;
	truncateFile(path: string, size: number, context: Context): Promise<Result<void, FileError>>;
	flushFile(path: string, context: Context): Promise<Result<void, FileError>>;
	flushDir(path: string, context: Context): Promise<Result<void, FileError>>;
	renameFile(sourcePath: string, destinationPath: string, context: Context): Promise<Result<void, FileError>>;
	fileInfo(path: string, context: Context): Promise<Result<FileInfo, FileError>>;
	openFileSearch(path: string, options: FileSearchOptions | undefined, context: Context): Promise<Result<FileSearch, FileError>>;
	listFiles(path: string, options: ListFilesOptions | undefined, context: Context): Promise<Result<FileListing, FileError>>;
	listDir(path: string, context: Context): Promise<Result<FileInfo[], FileError>>;
	openDirReader(path: string, context: Context): Promise<Result<DirReader, FileError>>;
	watch(targets: readonly WatchTarget[], onChange: (change: FileChange) => void, context: Context): Promise<Result<FileWatcher, FileError>>;
	canonicalPath(path: string, context: Context): Promise<Result<string, FileError>>;
	exists(path: string, context: Context): Promise<Result<boolean, FileError>>;
	createDir(path: string, options: {
		recursive?: boolean;
	} | undefined, context: Context): Promise<Result<void, FileError>>;
	remove(path: string, options: {
		recursive?: boolean;
		force?: boolean;
	} | undefined, context: Context): Promise<Result<void, FileError>>;
	createTempDir(prefix: string | undefined, context: Context): Promise<Result<string, FileError>>;
	createTempFile(options: {
		prefix?: string;
		suffix?: string;
	} | undefined, context: Context): Promise<Result<string, FileError>>;
	exec(command: string | readonly string[], options: ShellExecOptions | undefined, context: Context): Promise<Result<ShellExecResult, ExecutionError>>;
	cleanup(_context?: Context): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `id` | [Source](../../../../../packages/environments/src/node/local-environment.ts#L54) |
| `cwd` | [Source](../../../../../packages/environments/src/node/local-environment.ts#L55) |
| `constructor` | [Source](../../../../../packages/environments/src/node/local-environment.ts#L63) |
| `absolutePath` | [Source](../../../../../packages/environments/src/node/local-environment.ts#L89) |
| `joinPath` | [Source](../../../../../packages/environments/src/node/local-environment.ts#L92) |
| `pathCaseSensitive` | [Source](../../../../../packages/environments/src/node/local-environment.ts#L95) |
| `readTextFile` | [Source](../../../../../packages/environments/src/node/local-environment.ts#L98) |
| `readBinaryFile` | [Source](../../../../../packages/environments/src/node/local-environment.ts#L103) |
| `openTextLineReader` | [Source](../../../../../packages/environments/src/node/local-environment.ts#L108) |
| `readTextLines` | [Source](../../../../../packages/environments/src/node/local-environment.ts#L111) |
| `openBinaryReader` | [Source](../../../../../packages/environments/src/node/local-environment.ts#L135) |
| `writeFile` | [Source](../../../../../packages/environments/src/node/local-environment.ts#L142) |
| `appendFile` | [Source](../../../../../packages/environments/src/node/local-environment.ts#L149) |
| `truncateFile` | [Source](../../../../../packages/environments/src/node/local-environment.ts#L153) |
| `flushFile` | [Source](../../../../../packages/environments/src/node/local-environment.ts#L167) |
| `flushDir` | [Source](../../../../../packages/environments/src/node/local-environment.ts#L171) |
| `renameFile` | [Source](../../../../../packages/environments/src/node/local-environment.ts#L191) |
| `fileInfo` | [Source](../../../../../packages/environments/src/node/local-environment.ts#L197) |
| `openFileSearch` | [Source](../../../../../packages/environments/src/node/local-environment.ts#L205) |
| `listFiles` | [Source](../../../../../packages/environments/src/node/local-environment.ts#L213) |
| `listDir` | [Source](../../../../../packages/environments/src/node/local-environment.ts#L221) |
| `openDirReader` | [Source](../../../../../packages/environments/src/node/local-environment.ts#L240) |
| `watch` | [Source](../../../../../packages/environments/src/node/local-environment.ts#L243) |
| `canonicalPath` | [Source](../../../../../packages/environments/src/node/local-environment.ts#L262) |
| `exists` | [Source](../../../../../packages/environments/src/node/local-environment.ts#L266) |
| `createDir` | [Source](../../../../../packages/environments/src/node/local-environment.ts#L271) |
| `remove` | [Source](../../../../../packages/environments/src/node/local-environment.ts#L281) |
| `createTempDir` | [Source](../../../../../packages/environments/src/node/local-environment.ts#L291) |
| `createTempFile` | [Source](../../../../../packages/environments/src/node/local-environment.ts#L310) |
| `exec` | [Source](../../../../../packages/environments/src/node/local-environment.ts#L348) |
| `cleanup` | [Source](../../../../../packages/environments/src/node/local-environment.ts#L369) |

Referenced declarations: [`BinaryReader`](../filesystem.md#symbol-binaryreader), [`Context`](../../spine/context/index.md#symbol-context), [`DirReader`](../filesystem.md#symbol-dirreader), [`ExecutionEnv`](../execution-env.md#symbol-executionenv), [`ExecutionError`](../shell.md#symbol-executionerror), [`FileChange`](../filesystem.md#symbol-filechange), [`FileError`](../filesystem.md#symbol-fileerror), [`FileInfo`](../filesystem.md#symbol-fileinfo), [`FileListing`](../filesystem.md#symbol-filelisting), [`FileSearch`](../filesystem.md#symbol-filesearch), [`FileSearchOptions`](../filesystem.md#symbol-filesearchoptions), [`FileWatcher`](../filesystem.md#symbol-filewatcher), [`ListFilesOptions`](../filesystem.md#symbol-listfilesoptions), [`NodeWatchOptions`](file-watcher.md#symbol-nodewatchoptions), [`Result`](../result.md#symbol-result), [`ShellExecOptions`](../shell.md#symbol-shellexecoptions), [`ShellExecResult`](../shell.md#symbol-shellexecresult), [`TextLineReader`](../filesystem.md#symbol-textlinereader), [`WatchTarget`](../filesystem.md#symbol-watchtarget).
