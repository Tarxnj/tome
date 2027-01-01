# `@tome/environments`

[Package reference](README.md)

Source: [`packages/environments/src/index.ts`](../../../packages/environments/src/index.ts).

45 named exports. Runtime marks a JavaScript value. Type marks a type declaration or a type-only binding.

| Export | Availability | Kind | Declaration |
| --- | --- | --- | --- |
| [`BinaryReader`](../declarations/environments/filesystem.md#symbol-binaryreader) | type | interface | `BinaryReader` |
| [`DirReader`](../declarations/environments/filesystem.md#symbol-dirreader) | type | interface | `DirReader` |
| [`ExecutionEnv`](../declarations/environments/execution-env.md#symbol-executionenv) | type | interface | `ExecutionEnv` |
| [`ExecutionError`](../declarations/environments/shell.md#symbol-executionerror) | runtime, type | class | `ExecutionError` |
| [`ExecutionErrorCode`](../declarations/environments/shell.md#symbol-executionerrorcode) | type | type | `ExecutionErrorCode` |
| [`FileChange`](../declarations/environments/filesystem.md#symbol-filechange) | type | type | `FileChange` |
| [`FileError`](../declarations/environments/filesystem.md#symbol-fileerror) | runtime, type | class | `FileError` |
| [`FileErrorCode`](../declarations/environments/filesystem.md#symbol-fileerrorcode) | type | type | `FileErrorCode` |
| [`FileIgnoreRules`](../declarations/environments/file-ignore.md#symbol-fileignorerules) | runtime, type | class | `FileIgnoreRules` |
| [`FileInfo`](../declarations/environments/filesystem.md#symbol-fileinfo) | type | interface | `FileInfo` |
| [`FileKind`](../declarations/environments/filesystem.md#symbol-filekind) | type | type | `FileKind` |
| [`FileListEntry`](../declarations/environments/filesystem.md#symbol-filelistentry) | type | interface | `FileListEntry` |
| [`FileListing`](../declarations/environments/filesystem.md#symbol-filelisting) | type | interface | `FileListing` |
| [`FileSearch`](../declarations/environments/filesystem.md#symbol-filesearch) | type | interface | `FileSearch` |
| [`FileSearchMatch`](../declarations/environments/filesystem.md#symbol-filesearchmatch) | type | interface | `FileSearchMatch` |
| [`FileSearchOptions`](../declarations/environments/filesystem.md#symbol-filesearchoptions) | type | interface | `FileSearchOptions` |
| [`FileSearchResult`](../declarations/environments/filesystem.md#symbol-filesearchresult) | type | interface | `FileSearchResult` |
| [`FileSystem`](../declarations/environments/filesystem.md#symbol-filesystem) | type | interface | `FileSystem` |
| [`FileWatcher`](../declarations/environments/filesystem.md#symbol-filewatcher) | type | interface | `FileWatcher` |
| [`LineScan`](../declarations/environments/filesystem.md#symbol-linescan) | type | interface | `LineScan` |
| [`LineScanner`](../declarations/environments/line-scanner.md#symbol-linescanner) | runtime, type | class | `LineScanner` |
| [`ListFilesOptions`](../declarations/environments/filesystem.md#symbol-listfilesoptions) | type | interface | `ListFilesOptions` |
| [`NodeExecutionEnv`](../declarations/environments/node/local-environment.md#symbol-nodeexecutionenv) | runtime, type | class | `NodeExecutionEnv` |
| [`NodeWatchOptions`](../declarations/environments/node/file-watcher.md#symbol-nodewatchoptions) | type | interface | `NodeWatchOptions` |
| [`Result`](../declarations/environments/result.md#symbol-result) | type | type | `Result` |
| [`Shell`](../declarations/environments/shell.md#symbol-shell) | type | interface | `Shell` |
| [`ShellExecOptions`](../declarations/environments/shell.md#symbol-shellexecoptions) | type | interface | `ShellExecOptions` |
| [`ShellExecResult`](../declarations/environments/shell.md#symbol-shellexecresult) | type | interface | `ShellExecResult` |
| [`ShellOutputInfo`](../declarations/environments/shell.md#symbol-shelloutputinfo) | type | interface | `ShellOutputInfo` |
| [`ShellOutputSkip`](../declarations/environments/shell.md#symbol-shelloutputskip) | type | interface | `ShellOutputSkip` |
| [`ShellOutputWindow`](../declarations/environments/shell.md#symbol-shelloutputwindow) | type | interface | `ShellOutputWindow` |
| [`ShellSpillOptions`](../declarations/environments/shell.md#symbol-shellspilloptions) | type | interface | `ShellSpillOptions` |
| [`SshMachine`](../declarations/environments/node/ssh.md#symbol-sshmachine) | runtime, type | class | `SshMachine` |
| [`StreamDecoder`](../declarations/environments/text-decoder.md#symbol-streamdecoder) | runtime, type | class | `StreamDecoder` |
| [`TerminalSessions`](../declarations/environments/node/terminals.md#symbol-terminalsessions) | runtime, type | class | `TerminalSessions` |
| [`TextLine`](../declarations/environments/filesystem.md#symbol-textline) | type | interface | `TextLine` |
| [`TextLineReader`](../declarations/environments/filesystem.md#symbol-textlinereader) | type | interface | `TextLineReader` |
| [`WatchTarget`](../declarations/environments/filesystem.md#symbol-watchtarget) | type | interface | `WatchTarget` |
| [`err`](../declarations/environments/result.md#symbol-err) | runtime | value | `err` |
| [`getOrThrow`](../declarations/environments/result.md#symbol-getorthrow) | runtime | function | `getOrThrow` |
| [`getOrUndefined`](../declarations/environments/result.md#symbol-getorundefined) | runtime | function | `getOrUndefined` |
| [`ok`](../declarations/environments/result.md#symbol-ok) | runtime | value | `ok` |
| [`rangeDecoder`](../declarations/environments/text-decoder.md#symbol-rangedecoder) | runtime | function | `rangeDecoder` |
| [`startsWithBom`](../declarations/environments/text-decoder.md#symbol-startswithbom) | runtime | function | `startsWithBom` |
| [`toError`](../declarations/environments/result.md#symbol-toerror) | runtime | function | `toError` |
