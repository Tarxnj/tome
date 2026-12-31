# packages/environments/src/filesystem.ts

[API index](../../README.md)

Source: [`packages/environments/src/filesystem.ts`](../../../../packages/environments/src/filesystem.ts).

## Symbol `BinaryReader`

Kind: interface.

[Source declaration](../../../../packages/environments/src/filesystem.ts#L50).

```ts
export interface BinaryReader {
	info(context: Context): Promise<Result<FileInfo, FileError>>;
	read(offset: number, length: number, context: Context): Promise<Result<Uint8Array, FileError>>;
	scanLines(options: {
		startLine: number;
		endLine?: number;
	}, context: Context): Promise<Result<LineScan, FileError>>;
	close(context: Context): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `info` | [Source](../../../../packages/environments/src/filesystem.ts#L51) |
| `read` | [Source](../../../../packages/environments/src/filesystem.ts#L52) |
| `scanLines` | [Source](../../../../packages/environments/src/filesystem.ts#L53) |
| `close` | [Source](../../../../packages/environments/src/filesystem.ts#L54) |

Referenced declarations: [`Context`](../kit/context/index.md#symbol-context), [`FileError`](filesystem.md#symbol-fileerror), [`FileInfo`](filesystem.md#symbol-fileinfo), [`LineScan`](filesystem.md#symbol-linescan), [`Result`](result.md#symbol-result).

## Symbol `DirReader`

Kind: interface.

[Source declaration](../../../../packages/environments/src/filesystem.ts#L56).

```ts
export interface DirReader {
	next(maxEntries: number, context: Context): Promise<Result<{
		entries: FileInfo[];
		done: boolean;
	}, FileError>>;
	close(context: Context): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `next` | [Source](../../../../packages/environments/src/filesystem.ts#L57) |
| `close` | [Source](../../../../packages/environments/src/filesystem.ts#L58) |

Referenced declarations: [`Context`](../kit/context/index.md#symbol-context), [`FileError`](filesystem.md#symbol-fileerror), [`FileInfo`](filesystem.md#symbol-fileinfo), [`Result`](result.md#symbol-result).

## Symbol `FileChange`

Kind: type.

[Source declaration](../../../../packages/environments/src/filesystem.ts#L65).

```ts
export type FileChange = {
	readonly kind: "paths";
	readonly paths: string[];
} | {
	readonly kind: "overflow";
} | {
	readonly kind: "failed";
	readonly error: FileError;
};
```

Referenced declarations: [`FileError`](filesystem.md#symbol-fileerror).

## Symbol `FileError`

Kind: class.

[Source declaration](../../../../packages/environments/src/filesystem.ts#L14).

```ts
export declare class FileError extends Error {
	code: FileErrorCode;
	path?: string;
	constructor(code: FileErrorCode, message: string, path?: string, cause?: Error);
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `code` | [Source](../../../../packages/environments/src/filesystem.ts#L15) |
| `path` | [Source](../../../../packages/environments/src/filesystem.ts#L16) |
| `constructor` | [Source](../../../../packages/environments/src/filesystem.ts#L17) |

Referenced declarations: [`FileErrorCode`](filesystem.md#symbol-fileerrorcode).

## Symbol `FileErrorCode`

Kind: type.

[Source declaration](../../../../packages/environments/src/filesystem.ts#L5).

```ts
export type FileErrorCode = "aborted" | "not_found" | "permission_denied" | "not_directory" | "is_directory" | "invalid" | "not_supported" | "unknown";
```

## Symbol `FileInfo`

Kind: interface.

[Source declaration](../../../../packages/environments/src/filesystem.ts#L24).

```ts
export interface FileInfo {
	name: string;
	path: string;
	kind: FileKind;
	size: number;
	mtimeMs: number;
	/** A no-follow binary reader can offer an opaque revision for conditional replacement. */
	replaceRevision?: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `name` | [Source](../../../../packages/environments/src/filesystem.ts#L25) |
| `path` | [Source](../../../../packages/environments/src/filesystem.ts#L26) |
| `kind` | [Source](../../../../packages/environments/src/filesystem.ts#L27) |
| `size` | [Source](../../../../packages/environments/src/filesystem.ts#L28) |
| `mtimeMs` | [Source](../../../../packages/environments/src/filesystem.ts#L29) |
| `replaceRevision` | [Source](../../../../packages/environments/src/filesystem.ts#L31) |

Referenced declarations: [`FileKind`](filesystem.md#symbol-filekind).

## Symbol `FileKind`

Kind: type.

[Source declaration](../../../../packages/environments/src/filesystem.ts#L4).

```ts
export type FileKind = "file" | "directory" | "symlink";
```

## Symbol `FileListEntry`

Kind: interface.

[Source declaration](../../../../packages/environments/src/filesystem.ts#L81).

```ts
export interface FileListEntry {
	path: string;
	kind: FileKind;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `path` | [Source](../../../../packages/environments/src/filesystem.ts#L82) |
| `kind` | [Source](../../../../packages/environments/src/filesystem.ts#L83) |

Referenced declarations: [`FileKind`](filesystem.md#symbol-filekind).

## Symbol `FileListing`

Kind: interface.

[Source declaration](../../../../packages/environments/src/filesystem.ts#L85).

```ts
export interface FileListing {
	entries: FileListEntry[];
	truncated: boolean;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `entries` | [Source](../../../../packages/environments/src/filesystem.ts#L86) |
| `truncated` | [Source](../../../../packages/environments/src/filesystem.ts#L87) |

Referenced declarations: [`FileListEntry`](filesystem.md#symbol-filelistentry).

## Symbol `FileSearch`

Kind: interface.

[Source declaration](../../../../packages/environments/src/filesystem.ts#L109).

```ts
export interface FileSearch {
	query(text: string, options: {
		readonly limit?: number;
	} | undefined, context: Context): Promise<Result<FileSearchResult, FileError>>;
	close(context: Context): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `query` | [Source](../../../../packages/environments/src/filesystem.ts#L110) |
| `close` | [Source](../../../../packages/environments/src/filesystem.ts#L115) |

Referenced declarations: [`Context`](../kit/context/index.md#symbol-context), [`FileError`](filesystem.md#symbol-fileerror), [`FileSearchResult`](filesystem.md#symbol-filesearchresult), [`Result`](result.md#symbol-result).

## Symbol `FileSearchMatch`

Kind: interface.

[Source declaration](../../../../packages/environments/src/filesystem.ts#L96).

```ts
export interface FileSearchMatch {
	readonly path: string;
	readonly dir: boolean;
	readonly marks?: readonly number[];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `path` | [Source](../../../../packages/environments/src/filesystem.ts#L97) |
| `dir` | [Source](../../../../packages/environments/src/filesystem.ts#L98) |
| `marks` | [Source](../../../../packages/environments/src/filesystem.ts#L99) |

## Symbol `FileSearchOptions`

Kind: interface.

[Source declaration](../../../../packages/environments/src/filesystem.ts#L89).

```ts
export interface FileSearchOptions {
	readonly gitignore?: boolean;
	readonly exclude?: readonly string[];
	readonly defer?: readonly string[];
	readonly maxEntries?: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `gitignore` | [Source](../../../../packages/environments/src/filesystem.ts#L90) |
| `exclude` | [Source](../../../../packages/environments/src/filesystem.ts#L91) |
| `defer` | [Source](../../../../packages/environments/src/filesystem.ts#L92) |
| `maxEntries` | [Source](../../../../packages/environments/src/filesystem.ts#L93) |

## Symbol `FileSearchResult`

Kind: interface.

[Source declaration](../../../../packages/environments/src/filesystem.ts#L102).

```ts
export interface FileSearchResult {
	readonly matches: readonly FileSearchMatch[];
	readonly scanned: number;
	readonly complete: boolean;
	readonly truncated: boolean;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `matches` | [Source](../../../../packages/environments/src/filesystem.ts#L103) |
| `scanned` | [Source](../../../../packages/environments/src/filesystem.ts#L104) |
| `complete` | [Source](../../../../packages/environments/src/filesystem.ts#L105) |
| `truncated` | [Source](../../../../packages/environments/src/filesystem.ts#L106) |

Referenced declarations: [`FileSearchMatch`](filesystem.md#symbol-filesearchmatch).

## Symbol `FileSystem`

Kind: interface.

[Source declaration](../../../../packages/environments/src/filesystem.ts#L118).

```ts
export interface FileSystem {
	readonly id: string;
	cwd: string;
	absolutePath(path: string, context: Context): Promise<Result<string, FileError>>;
	joinPath(parts: string[], context: Context): Promise<Result<string, FileError>>;
	/** Case rules for identity comparisons, including paths that do not exist yet. Omission means case-sensitive. */
	pathCaseSensitive?(path: string, context: Context): Promise<Result<boolean, FileError>>;
	readTextFile(path: string, context: Context): Promise<Result<string, FileError>>;
	openTextLineReader(path: string, context: Context): Promise<Result<TextLineReader, FileError>>;
	readTextLines(path: string, options: {
		maxLines?: number;
	} | undefined, context: Context): Promise<Result<string[], FileError>>;
	readBinaryFile(path: string, context: Context): Promise<Result<Uint8Array, FileError>>;
	openBinaryReader(path: string, options: {
		noFollow?: boolean;
	} | undefined, context: Context): Promise<Result<BinaryReader, FileError>>;
	/** Publish the complete contents only if the path does not exist. Return false on collision. */
	createFile?(path: string, content: string | Uint8Array, context: Context): Promise<Result<boolean, FileError>>;
	/** Replace a regular file under cwd only if its revision and complete SHA-256 digest still match. Return false on conflict. */
	replaceFile?(path: string, expected: {
		revision: string;
		sha256: string;
	}, content: string | Uint8Array, context: Context): Promise<Result<boolean, FileError>>;
	writeFile(path: string, content: string | Uint8Array, context: Context): Promise<Result<void, FileError>>;
	appendFile(path: string, content: string | Uint8Array, context: Context): Promise<Result<void, FileError>>;
	truncateFile(path: string, size: number, context: Context): Promise<Result<void, FileError>>;
	flushFile(path: string, context: Context): Promise<Result<void, FileError>>;
	/** Persist directory entries after creating, renaming or removing files. */
	flushDir(path: string, context: Context): Promise<Result<void, FileError>>;
	renameFile(sourcePath: string, destinationPath: string, context: Context): Promise<Result<void, FileError>>;
	fileInfo(path: string, context: Context): Promise<Result<FileInfo, FileError>>;
	listDir(path: string, context: Context): Promise<Result<FileInfo[], FileError>>;
	openFileSearch?(path: string, options: FileSearchOptions | undefined, context: Context): Promise<Result<FileSearch, FileError>>;
	listFiles?(path: string, options: ListFilesOptions | undefined, context: Context): Promise<Result<FileListing, FileError>>;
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
	cleanup(context?: Context): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `id` | [Source](../../../../packages/environments/src/filesystem.ts#L119) |
| `cwd` | [Source](../../../../packages/environments/src/filesystem.ts#L120) |
| `absolutePath` | [Source](../../../../packages/environments/src/filesystem.ts#L121) |
| `joinPath` | [Source](../../../../packages/environments/src/filesystem.ts#L122) |
| `pathCaseSensitive` | [Source](../../../../packages/environments/src/filesystem.ts#L124) |
| `readTextFile` | [Source](../../../../packages/environments/src/filesystem.ts#L125) |
| `openTextLineReader` | [Source](../../../../packages/environments/src/filesystem.ts#L126) |
| `readTextLines` | [Source](../../../../packages/environments/src/filesystem.ts#L127) |
| `readBinaryFile` | [Source](../../../../packages/environments/src/filesystem.ts#L132) |
| `openBinaryReader` | [Source](../../../../packages/environments/src/filesystem.ts#L133) |
| `createFile` | [Source](../../../../packages/environments/src/filesystem.ts#L139) |
| `replaceFile` | [Source](../../../../packages/environments/src/filesystem.ts#L141) |
| `writeFile` | [Source](../../../../packages/environments/src/filesystem.ts#L147) |
| `appendFile` | [Source](../../../../packages/environments/src/filesystem.ts#L148) |
| `truncateFile` | [Source](../../../../packages/environments/src/filesystem.ts#L149) |
| `flushFile` | [Source](../../../../packages/environments/src/filesystem.ts#L150) |
| `flushDir` | [Source](../../../../packages/environments/src/filesystem.ts#L152) |
| `renameFile` | [Source](../../../../packages/environments/src/filesystem.ts#L153) |
| `fileInfo` | [Source](../../../../packages/environments/src/filesystem.ts#L154) |
| `listDir` | [Source](../../../../packages/environments/src/filesystem.ts#L155) |
| `openFileSearch` | [Source](../../../../packages/environments/src/filesystem.ts#L156) |
| `listFiles` | [Source](../../../../packages/environments/src/filesystem.ts#L161) |
| `openDirReader` | [Source](../../../../packages/environments/src/filesystem.ts#L166) |
| `watch` | [Source](../../../../packages/environments/src/filesystem.ts#L167) |
| `canonicalPath` | [Source](../../../../packages/environments/src/filesystem.ts#L172) |
| `exists` | [Source](../../../../packages/environments/src/filesystem.ts#L173) |
| `createDir` | [Source](../../../../packages/environments/src/filesystem.ts#L174) |
| `remove` | [Source](../../../../packages/environments/src/filesystem.ts#L179) |
| `createTempDir` | [Source](../../../../packages/environments/src/filesystem.ts#L184) |
| `createTempFile` | [Source](../../../../packages/environments/src/filesystem.ts#L185) |
| `cleanup` | [Source](../../../../packages/environments/src/filesystem.ts#L189) |

Referenced declarations: [`BinaryReader`](filesystem.md#symbol-binaryreader), [`Context`](../kit/context/index.md#symbol-context), [`DirReader`](filesystem.md#symbol-dirreader), [`FileChange`](filesystem.md#symbol-filechange), [`FileError`](filesystem.md#symbol-fileerror), [`FileInfo`](filesystem.md#symbol-fileinfo), [`FileListing`](filesystem.md#symbol-filelisting), [`FileSearch`](filesystem.md#symbol-filesearch), [`FileSearchOptions`](filesystem.md#symbol-filesearchoptions), [`FileWatcher`](filesystem.md#symbol-filewatcher), [`ListFilesOptions`](filesystem.md#symbol-listfilesoptions), [`Result`](result.md#symbol-result), [`TextLineReader`](filesystem.md#symbol-textlinereader), [`WatchTarget`](filesystem.md#symbol-watchtarget).

## Symbol `FileWatcher`

Kind: interface.

[Source declaration](../../../../packages/environments/src/filesystem.ts#L69).

```ts
export interface FileWatcher {
	readonly mode: "native" | "polling";
	stop(context: Context): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `mode` | [Source](../../../../packages/environments/src/filesystem.ts#L70) |
| `stop` | [Source](../../../../packages/environments/src/filesystem.ts#L71) |

Referenced declarations: [`Context`](../kit/context/index.md#symbol-context).

## Symbol `LineScan`

Kind: interface.

[Source declaration](../../../../packages/environments/src/filesystem.ts#L41).

```ts
export interface LineScan {
	newlines: number;
	start: number;
	end: number;
	firstLineEnd: number;
	lastLineStart: number;
	selectedBytes: number;
	firstLineBytes: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `newlines` | [Source](../../../../packages/environments/src/filesystem.ts#L42) |
| `start` | [Source](../../../../packages/environments/src/filesystem.ts#L43) |
| `end` | [Source](../../../../packages/environments/src/filesystem.ts#L44) |
| `firstLineEnd` | [Source](../../../../packages/environments/src/filesystem.ts#L45) |
| `lastLineStart` | [Source](../../../../packages/environments/src/filesystem.ts#L46) |
| `selectedBytes` | [Source](../../../../packages/environments/src/filesystem.ts#L47) |
| `firstLineBytes` | [Source](../../../../packages/environments/src/filesystem.ts#L48) |

## Symbol `ListFilesOptions`

Kind: interface.

[Source declaration](../../../../packages/environments/src/filesystem.ts#L73).

```ts
export interface ListFilesOptions {
	hidden?: boolean;
	gitignore?: boolean;
	exclude?: readonly string[];
	maxEntries?: number;
	maxBytes?: number;
	timeoutMs?: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `hidden` | [Source](../../../../packages/environments/src/filesystem.ts#L74) |
| `gitignore` | [Source](../../../../packages/environments/src/filesystem.ts#L75) |
| `exclude` | [Source](../../../../packages/environments/src/filesystem.ts#L76) |
| `maxEntries` | [Source](../../../../packages/environments/src/filesystem.ts#L77) |
| `maxBytes` | [Source](../../../../packages/environments/src/filesystem.ts#L78) |
| `timeoutMs` | [Source](../../../../packages/environments/src/filesystem.ts#L79) |

## Symbol `TextLine`

Kind: interface.

[Source declaration](../../../../packages/environments/src/filesystem.ts#L33).

```ts
export interface TextLine {
	text: string;
	terminated: boolean;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `text` | [Source](../../../../packages/environments/src/filesystem.ts#L34) |
| `terminated` | [Source](../../../../packages/environments/src/filesystem.ts#L35) |

## Symbol `TextLineReader`

Kind: interface.

[Source declaration](../../../../packages/environments/src/filesystem.ts#L37).

```ts
export interface TextLineReader {
	readLine(context: Context): Promise<Result<TextLine | undefined, FileError>>;
	close(context: Context): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `readLine` | [Source](../../../../packages/environments/src/filesystem.ts#L38) |
| `close` | [Source](../../../../packages/environments/src/filesystem.ts#L39) |

Referenced declarations: [`Context`](../kit/context/index.md#symbol-context), [`FileError`](filesystem.md#symbol-fileerror), [`Result`](result.md#symbol-result), [`TextLine`](filesystem.md#symbol-textline).

## Symbol `WatchTarget`

Kind: interface.

[Source declaration](../../../../packages/environments/src/filesystem.ts#L60).

```ts
export interface WatchTarget {
	path: string;
	recursive?: boolean;
	exclude?: {
		hidden?: boolean;
		names?: readonly string[];
	};
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `path` | [Source](../../../../packages/environments/src/filesystem.ts#L61) |
| `recursive` | [Source](../../../../packages/environments/src/filesystem.ts#L62) |
| `exclude` | [Source](../../../../packages/environments/src/filesystem.ts#L63) |
