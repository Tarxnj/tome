# `@tome/environments`

`@tome/environments` defines `ExecutionEnv` for files, directories, watches and shell commands. Use `NodeExecutionEnv` on this computer or `SshMachine` for a remote folder. Test custom adapters with the conformance suite.

The Node adapter uses `@tome/kit` for context, cancellation and output handling and `ignore` for file exclusion rules. It needs no native worker. For Windows SSH targets and remote Unix accounts without a supported Node.js runtime, [build the standalone workers](#use-a-remote-workspace).

Use a tome workspace or local release tarballs. The package declares Node.js `>=22.19.0 <26 || >=26.15.1` and has no optional npm dependencies. `NodeExecutionEnv` requires Node file and process APIs. Import its interface with `import type { ExecutionEnv } from "@tome/environments"` when implementing another host. This type-only import works without Node globals. Running the built-in environment still requires Node.js.

## Security model

`NodeExecutionEnv` runs directly on the host machine without path confinement or process sandboxing. Absolute paths, `~`, `..`, and shell commands execute with the permissions of the Node process. For untrusted models or prompts, implement `ExecutionEnv` against an isolated container or VM.

## Resource ownership

A timeout applies while the command is running. Once it exits, the Node environment preserves the exit code and drains output until the pipes close. If a background process keeps a pipe open, capture stops after 100 ms of silence or one second of continued output. The result includes `outputDetached: true` and the log contains only the bytes captured. Writes already queued for the log finish before `exec()` returns.

Abort the call's context to stop the command's process group. Cancellation while `exec()` drains output or closes the log can return `aborted` even after the command exits. A log write failure can stop a running command and fail the call. A timeout or cancellation includes a partial log path only if the log closed successfully. Check the workspace before repeating a command with side effects.

Call `env.cleanup()` on shutdown to terminate pending commands and remove temporary files and their private directories. When local cleanup interrupts a command, its result omits the path to any discarded output log. Remove directories from `createTempDir()` yourself. They remain on the machine after cleanup or a worker disconnect.

If the operating system rejects a signal, `exec()` can return an error while its child still runs. A later `cleanup()` tries to stop that child again. The child handle alone does not keep the Node host running.

If you override `createTempDir()`, return a fresh directory with a normalized path for each call. `createTempFile()` rejects a path that differs from the resulting file's parent and leaves that directory untouched.

Use regular files for text and binary reads, writes and appends. On Unix, the Node environment rejects named pipes with `invalid` without waiting for another process to open the pipe.

If you cancel a local binary reader’s `info()`, `read()` or `scanLines()` during file access, it returns an `aborted` error. Retry on the same reader with a fresh context.

The local environment checks for cancellation before creating a file or changing its contents. Once a write or append starts, the call returns the filesystem result even if you cancel it. This avoids retrying an append that already succeeded. A disk error can still leave a partial write.

If a directory page fails or you cancel it, retry `next()` on the same open reader with a fresh context. You can ask for a smaller page. The reader returns entries it already inspected before moving on. It skips a name if the file disappears before inspection. Directory contents can change between reads.

The Node environment emits a warning if a file or directory handle fails to close or it cannot remove a temporary directory. A cleanup warning alone is no reason to repeat a write. Check the file before retrying.

A background descendant that outlives a completed `exec()` call is caller-owned; `cleanup()` does not supervise it. Keep a command in the foreground for as long as the environment should own it, or manage background jobs with a separate process supervisor. Close file and directory readers, call `stop()` on watchers, and remove directories returned by `createTempDir()` when their contents are no longer needed.

## Path case rules

`FileSystem.pathCaseSensitive(path, context)` optionally reports the target filesystem's case rules for a canonical absolute path, including a file that does not exist yet. An adapter that omits the method uses case-sensitive identity comparisons. An adapter can choose rules by directory or volume.

`NodeExecutionEnv` and both SSH workers treat paths as case-insensitive by default on Windows and macOS. Elsewhere, they use case-sensitive comparisons. This keeps concurrent edits to common aliases in the same queue. File operations keep the supplied spelling. Local callers can set `caseSensitivePaths` to match a particular volume. SSH uses the remote operating system.

## Exports

Use `import type { ExecutionEnv } from "@tome/environments"` in portable clients. The contract works without Node globals. The root also retains `NodeExecutionEnv`, `SshMachine` and `TerminalSessions` for Node applications. Import SSH enrollment, terminal framing and byte replay helpers from `@tome/environments/node`.

| Entry point                      | Contents                                                                                                        |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `@tome/environments`             | `ExecutionEnv`, `Result`, `FileError`, `ExecutionError`, `getOrThrow`, `NodeExecutionEnv`, path and watch types |
| `@tome/environments/node`        | `NodeExecutionEnv`, `NodeWatchOptions`, `SshMachine`, `TerminalSessions`                                        |
| `@tome/environments/conformance` | `createEnvConformance`, `createExpectAssertions`, `registerEnvConformance`                                      |

Use `registerEnvConformance` to test another environment against the same contract. Turn on `createFile: true` for create-only uploads and `listFiles: true` for directory listings. The upload check races two writers with different contents and verifies that only the winning file remains.

For a worker that runs string commands in PowerShell, pass `commandShell: "powershell"`. The argument-vector checks use a POSIX shell, by default `["sh", "-c"]`. Set `shell` to select a different POSIX interpreter on the target.

## Example

```ts
import { BACKGROUND_CONTEXT } from "@tome/kit/context";
import { getOrThrow, NodeExecutionEnv } from "@tome/environments";

const env = new NodeExecutionEnv({ cwd: process.cwd() });
try {
	const files = getOrThrow(await env.listDir(".", BACKGROUND_CONTEXT));
	let output = "";
	const shell = getOrThrow(
		await env.exec(
			[process.execPath, "-e", 'console.log("hello")'],
			{
				onOutput: (text) => {
					output += text;
				},
			},
			BACKGROUND_CONTEXT,
		),
	);
	console.log(files.length, shell.exitCode, output);
} finally {
	await env.cleanup();
}
```

Use `listDir()` for one directory. `NodeExecutionEnv.listFiles()` visits a directory tree in name order, depth first. It follows a directory link selected as the root and lists nested symlinks without following them. It skips `.git` and checks for a work tree with a `HEAD` file. An empty `.git` directory leaves any enclosing work tree in effect. In a linked work tree the listing follows the `gitdir:` pointer and `commondir` to find the shared `info/exclude`. The work tree’s own `.gitignore` rules take precedence. This lookup runs without starting Git. Set `hidden: false` to skip dotfiles, `gitignore: false` to bypass ignore rules or `exclude` to omit names. `maxEntries`, `maxBytes` and `timeoutMs` limit the result. Each path counts its UTF-8 bytes plus two bytes for the kind and separator. Check `truncated` before treating the list as complete.

## Configure commands and watches

The constructor requires `cwd`. `shellPath` selects the shell for string commands, `shellEnv` supplies its environment, and `watch` configures native or polling file watches. An argument array executes a program directly. A string runs through the configured shell. Bash and PowerShell must be available on the host when used.

`exec()` accepts a per-call `cwd`, `env`, `inheritEnv`, `timeout` in seconds, `onOutput`, and output `window` or `spill` options. Read `exitCode` after a successful `Result`: a nonzero program exit is distinct from an execution error such as a timeout. File and command operations return `{ ok: true, value }` or `{ ok: false, error }`. Use `getOrThrow()` when the caller handles exceptions, or inspect the error code for recovery.

If a command cannot start, check the executable, current directory, and environment. If a watch reports `overflow`, rescan its targets rather than assuming every path change was delivered. The exact [environment contract](dist/execution-env.d.ts), [Node options](dist/node/index.d.ts), and [watch options](dist/node/file-watcher.d.ts) ship in the tarball. Repository examples are cataloged in [examples/README.md](../../examples/README.md).

See the [public API by import path](../../docs/api/environments/README.md) for all supported entries and signatures.

A live output window keeps a tail of each command's combined streams. A skipped range carries byte and newline counts so a caller can detect gaps. An empty window reports only the gap and its stream. Set `spill` to retain the full bytes separately. To benchmark the native window with a single stream and with interleaved output, run `go test -bench=CommandWindow -benchmem` in `packages/environments/native`.

## Find files for completion

Call `env.openFileSearch(directory, options, context)` on a Node or SSH environment. The Node worker indexes in the background. The native worker builds the initial index before returning the handle. Both keep the index on the machine that owns the files.

Call `query(text, { limit }, context)` on the handle. A trailing slash lists immediate children. A query such as `src/idx !test` finds paths under `src/` with the letters in order and excludes names containing `test`. Use `^` for a prefix, `$` for a suffix or `'` for a literal substring. The optional `marks` array gives the matching UTF-16 positions in each path. Check `complete` before relying on the result and call `close(context)` when the picker closes.

The default index holds up to 500,000 entries, reads nested `.gitignore` files and skips `.git`. Inside a work tree it also reads `info/exclude` and inherits `.gitignore` rules from the work tree root down to the search directory. Set `gitignore: false` to bypass these rules. Use `exclude` for names to omit. Use `defer` for directories to open only when a query enters them, such as `vendor` or `*.cache`. A query returns up to 20 matches by default. The `truncated` flag describes the index, independent of the query limit.

## Resume a terminal stream

For a terminal that multiple clients can view, create one `TerminalBuffer` from `@tome/environments/node` for each shell and pass raw output to `append(bytes)`. A client’s first `read()` returns an independent buffer, its starting `offset`, the number of `skipped` bytes and the `next` byte position. Use `read(next)` when the client reconnects. Only advance its cursor for bytes the client actually received. Keep the decoder if the stream is continuous. Clear it when `skipped` is positive or the shell changes. History defaults to 128 KiB and is held in memory.

## Keep a terminal running

Import `TerminalSessions` from `@tome/environments/node`. Give it an absolute `directory` owned by the current account with private permissions. The service starts on first open, accepts local connections only and exits once the last shell closes. Use a separate `scope` for each workspace, set `cwd` and pass just the environment variables each shell may inherit. The service uses Python 3 to allocate a Unix PTY. Windows uses pipes to the system command shell with line input.

Anyone who can access the service directory can control its shells. Keep that directory outside projects and backups. Scopes separate sessions within that account. Omit `directory` to use tmux for the same named-shell operations.

```ts
const terminals = new TerminalSessions({ scope: projectId, cwd, env, directory });
if (!(await terminals.list()).includes("build")) await terminals.open("build");
await terminals.send("build", "npm test", "Enter");
const recent = await terminals.read("build", 80);
```

The `send` method types the text, then sends the optional key. Pass `"Enter"` explicitly to submit the line. On a Unix PTY, use `BSpace` or `Delete` for corrections, `Left`, `Right`, `Home` and `End` to move, and `Up` or `Down` for history. `Tab`, `Escape`, `C-c` and `C-d` go to the foreground program. Windows line input supports text and Enter. Use `read` for recent text and `connect` on a built-in session for the original bytes. Await each viewer’s `write` before sending another paste. Detaching cancels pending writes and leaves the session running. To end a built-in session, call `await terminals.close("build")`. On Unix, tome signals the terminal’s foreground job before closing its shell. A program that has detached from the terminal may continue running. Check the transcript before retrying because some bytes may already have reached the terminal.

Use `observe(name, previousCursor, signal)` for text since a reader’s last call. Each reader keeps its own cursor. The observation includes `foreground`, `columns` and `rows`. A Unix PTY reports which process group owns the terminal. tmux reports the current program name, which the adapter uses to recognize common shells. Windows line input reports `unknown`. A foreground shell alone cannot tell you whether a command succeeded.

```ts
const before = await terminals.observe("build");
await terminals.send("build", "npm test", "Enter");
const next = await terminals.observe("build", before.cursor);
console.log(next.foreground, next.text);
```

The built-in service shares its byte position with `connect`. Check `skipped` for overwritten bytes. tmux supplies a rendered history window. Its cursor holds the byte count and a digest of the previous text. When the history changes underneath a cursor or the shell is replaced, `reset` indicates that the retained text is being returned again. Use `capture(name)` for just the visible tmux pane. It returns `undefined` on the built-in service.

A new client with the same scope can read the same shell after the app restarts. Use `attach(name)` for the argv of an interactive client. The client waits for a slow output reader and detaches when its output pipe closes. The shell stays available to other viewers. A built-in session also supports `connect(name, { instance, offset })`. Omit the second argument for the first connection. Iterate `connection.output`, keep the instance ID and count the bytes you received from `connection.offset`. Use `write(bytes)` to send input and `resize(columns, rows)` to update its size. Call `detach()` to disconnect from the stream. If the instance ID changes, start a new decoder. A positive `skipped` count signals an overrun. Supply a nonempty instance ID and a nonnegative byte offset from that instance. Both the text reader and the stream check that the returned position accounts for any skipped bytes. A blocked viewer disconnects once its output queue exceeds 2 MiB. Reconnect with the last consumed byte position. Each Windows attachment decodes pasted UTF-8 text and line endings across write boundaries. Call `close(name)` to end the session. Closing the final shell lets the idle worker exit even if a viewer stopped reading. Power loss ends the process. Keep an external record of completed work when recovery matters.

## Run a remote command

`new SshMachine({ host: "studio" })` uses the system OpenSSH client and a configured host alias. Set `config` for a specific client configuration file. Set up keys and verify the host fingerprint before connecting. The client uses batch mode and requires a known host. Only pass authorized shell commands to `exec(command, signal)`. It returns up to 2 MiB of standard output and the last 8,192 characters of standard error. A failed command, oversized output or a timeout after two minutes rejects the call. Cancellation and timeout ask the local SSH client to exit, then force it to stop if it is still running after three seconds. Pass a lifetime `signal` to `SshMachine` to disconnect the machine and prevent further requests, including on open backup stores. Disconnecting cannot guarantee a remote process has stopped.

`await machine.forward(3000)` binds an ephemeral local loopback port. A connection to that port reaches port 3000 on the remote loopback interface. The SSH connection opens on first use. Call `close()` on the returned handle to release the listener and connected sockets.

## Store encrypted backups over SSH

Call `machine.backupStore(directory)` for an existing private directory on the trusted remote computer. The returned object implements the [remote backup contract](../kit/README.md#store-encrypted-revisions-remotely). The directory must be canonical and the filesystem must support hard links. The remote end receives encrypted objects when used with `writeRemoteReplica`. Always `await store.close()` in a `finally` block.

The store reuses a single worker connection. Each object can hold up to 32 MiB. Reads require a size limit. Creating or copying an object leaves any existing destination intact. Removing an absent object succeeds. A missing or invalid removal acknowledgement leaves the outcome uncertain. Check the object before continuing cleanup.

## Use a remote workspace

Use `machine.environment("/srv/project")` or `machine.environment("C:/work/project")` with an existing folder. On POSIX the default checks the noninteractive SSH path for Node.js `>=22.19.0 <26 || >=26.15.1`. Where available, tome streams its JavaScript worker over SSH. Otherwise, and for Windows, it installs the matching native worker under the remote account. Set `worker: "node"` to forbid installation or `worker: "native"` to require a standalone executable.

The native Windows worker runs string commands in Windows PowerShell. Pass an argument vector to start a program directly. Open text and binary readers keep reading the same file after a rename, even if a new file takes its place.

Concurrent requests share one worker startup. Each request keeps the value of `env.cwd` it started with, even if you change folders before the worker connects. If the worker exits during startup, each waiting request fails. The next request starts a new worker. Check the previous outcome before retrying a write or command.

Run `npm run build:native -w @tome/environments` with Go 1.24 or later on the build computer. The seven targets are x64 and ARM64 Linux, macOS and Windows, plus Android ARM64. The regular build creates them when it finds Go 1.24 or later. With an older or missing compiler it clears previous native artifacts and builds only the JavaScript worker. The standalone build prepares all requested workers before replacing the previous set. A compilation error leaves that set intact. Use `npm run build:native -w @tome/environments -- --host` to replace it with a worker for the build computer alone. Native setup checks that the remote folder uses the detected system’s path format before installing a worker. It checks the bundle digest, verifies uploaded bytes, and checks the executable on every start. The executable accepts requests only through SSH standard input. Its cache is `~/.local/share/tome/workers/<digest>` or `%LOCALAPPDATA%\\tome\\workers\\<digest>`. Call `await machine.removeWorker()` to remove this build on the trusted computer after closing its sessions. The remote account needs no compiler or additional service.

Android ARM64 needs an SSH shell with `/system/bin/getprop`, a SHA-256 command and a home directory where the account can run its own binaries. The native worker uses Bash on the account’s path or `/system/bin/sh`. When `TMPDIR` is unset, the launcher creates `$HOME/.cache/tome/tmp`. Device policies can prohibit launching downloaded executables. Verify this on the target before relying on the native worker.

For an address outside your SSH configuration, call `identifySshHost({ hostname, port })`, show `fingerprint`, and verify it through an independent channel. After confirmation, pass `connection: { hostname, port, user, hostKey, authentication }` to `SshMachine`. Choose `{ kind: "system" }`, `{ kind: "identity", privateKey, passphrase? }` or `{ kind: "password", password }`. To enroll a new identity, give the administrator only the public key from `generateSshIdentity()`. Each connection checks the pinned key. Use `await machine.prepareTerminal(cwd)` for a managed interactive session, pass the returned `argv` and `environment` only to its process and call `close()` on exit. This deletes the temporary identity and closes any pending password prompt. Pass an abort signal to the constructor to revoke the connection and close its forwards.

```ts
import { SshMachine } from "@tome/environments/node";
import { BACKGROUND_CONTEXT } from "@tome/kit/context";

const machine = new SshMachine({ host: "build" });
const env = machine.environment("/srv/project");
try {
	const file = await env.readTextFile("README.md", BACKGROUND_CONTEXT);
	if (!file.ok) throw file.error;
	const check = await env.exec(
		["npm", "test"],
		{
			onOutput: (text) => process.stdout.write(text),
		},
		BACKGROUND_CONTEXT,
	);
	if (!check.ok) throw check.error;
	console.log(check.value.exitCode);
} finally {
	await env.cleanup();
}
```

The remote account controls access. The working directory sets the starting path. Use a dedicated account for untrusted projects. Only connect to trusted machines.

On Linux and macOS the native worker runs string commands with Bash or `/bin/sh`. On Windows it uses Windows PowerShell. An argument array starts the program directly. The native worker polls for file changes. Use a binary reader for files over 32 MiB and request up to 32 MiB at a time. The native index also stops at 32 MiB of paths or 30 seconds per walk. Check `truncated` before treating the index as complete.

A disconnect or worker pipe error ends pending calls and invalidates open handles. Reopen handles on the next connection. The worker never replays a command on reconnect. A watch reports failure once. Its observer can start a new watch from the failure handler. An exception in a watch observer leaves unrelated requests running. Throwing from a command’s `onOutput` requests cancellation and stops further output for that command.

If you cancel a request after dispatch, the client waits up to 1.5 seconds for the worker's result. A completed write can still report success. If the timer expires, the call returns `aborted` and the client ignores late replies. The remote outcome remains unknown. Check the remote state before retrying a write or command after a timeout or disconnect.

The client checks each reply against the requested operation. It rejects a nonnumeric exit code, an invalid directory entry or a handle returned for a different request. An invalid success reply produces a file or execution error. The remote action may already have taken effect.

For a human-operated terminal, `machine.terminal("/srv/project")` returns an argument list beginning with `ssh`. Run it directly in a PTY without a local shell. Pass an absolute drive path such as `C:/work/project` for Windows PowerShell. If the remote folder cannot be opened, the session exits. The terminal uses the remote account’s permissions.

Pass `{ tmuxSession: "project_42" }` as the second argument to start or reconnect to a named session on a Unix host with tmux. tome selects a dedicated tmux server named `tome-<session>` for each name. Reuse the same name after reconnecting. Give each workspace its own name. An existing session keeps its working directory. Detach to leave programs running, or exit the last shell to end the session. Processes cannot survive a remote reboot through tmux alone.

For programmatic control, pass an existing Unix execution environment as `remote` to `new TerminalSessions({ scope, cwd: env.cwd, remote: env })`. Its named sessions run under a separate tmux server on that machine. Commands, keys and queries go through `env.exec` as argument arrays. An absent tmux server returns an empty session list. A missing executable, invalid pane size or failed connection reports an error. The local `attach` and `connect` methods are unavailable in this mode. Keep one scope per chat and machine. Close the sessions you own before releasing the environment. An SSH disconnect leaves tmux programs running until someone closes them or the machine restarts.
