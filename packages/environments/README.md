# `@tome/environments`

`@tome/environments` defines the `ExecutionEnv` interface for file, directory, watch, and shell operations, ships a pure TypeScript `NodeExecutionEnv` implementation, and exports a reusable conformance suite for custom environment adapters (Docker, SSH, E2B, Modal, or virtual filesystems).

It uses `@tome/spine` for context, cancellation and output handling and `ignore` for file exclusion rules. It requires no Rust toolchain or native binaries.

Use a tome workspace or local release tarballs. The package declares Node.js `>=22.19.0 <26 || >=26.15.1` and has no optional npm dependencies. `NodeExecutionEnv` requires Node file and process APIs. Import its interface with `import type { ExecutionEnv } from "@tome/environments"` when implementing another host. This type-only import works without Node globals. Running the built-in environment still requires Node.js.

## Security model

`NodeExecutionEnv` runs directly on the host machine without path confinement or process sandboxing. Absolute paths, `~`, `..`, and shell commands execute with the permissions of the Node process. For untrusted models or prompts, implement `ExecutionEnv` against an isolated container or VM.

## Resource ownership

A timeout applies while the command is running. Once it exits, the Node environment preserves the exit code and drains output until the pipes close. If a background process keeps a pipe open, capture stops after 100 ms of silence or one second of continued output. The result includes `outputDetached: true` and the log contains only the bytes captured. Writes already queued for the log finish before `exec()` returns.

Abort the call's context to stop the command's process group. Cancellation while `exec()` drains output or closes the log can return `aborted` even after the command exits. A log write failure can stop a running command and fail the call. A timeout or cancellation includes a partial log path only if the log closed successfully. Check the workspace before repeating a command with side effects.

Call `env.cleanup()` on shutdown to terminate commands whose `exec()` calls are still pending and remove temporary directories created by `createTempFile()`. When cleanup interrupts a command, its result omits the path to any discarded output log.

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

`NodeExecutionEnv` defaults to case-insensitive paths on Windows and case-sensitive paths elsewhere. Pass `caseSensitivePaths: false` for a case-insensitive volume on another platform, or `true` for a case-sensitive Windows directory. This changes identity comparisons; file operations keep the supplied spelling. The SSH environment obtains the rules from its remote Node worker.

## Exports

| Entry point                      | Contents                                                                                                        |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `@tome/environments`             | `ExecutionEnv`, `Result`, `FileError`, `ExecutionError`, `getOrThrow`, `NodeExecutionEnv`, path and watch types |
| `@tome/environments/node`        | `NodeExecutionEnv`, `NodeWatchOptions`, `SshMachine`, `TerminalSessions`                                        |
| `@tome/environments/conformance` | `createEnvConformance`, `createExpectAssertions`, `registerEnvConformance`                                      |

## Example

```ts
import { BACKGROUND_CONTEXT } from "@tome/spine/context";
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

## Find files for completion

Call `env.openFileSearch(directory, options, context)` on a Node environment. The directory walk runs in the background. Call `query(text, { limit }, context)` on the returned handle to read matches and character positions. A trailing slash lists the directory’s immediate entries. The result reports how many entries have been indexed and whether the current walk is complete. Call `close(context)` when the picker closes.

The default index holds up to 500,000 entries, reads nested `.gitignore` files, and skips `.git`. Use `exclude` for entry names to omit and `defer` for directory names to expand when a query enters them. Portable filesystem adapters can supply this optional capability.

## Keep a terminal running

Import `TerminalSessions` from `@tome/environments/node`. It needs tmux on the host. Choose a stable `scope` per workspace, set `cwd` and pass the environment variables the shell may inherit. The scope selects a tmux server for the current OS user. It provides no OS isolation.

```ts
const terminals = new TerminalSessions({ scope: projectId, cwd, env });
if (!(await terminals.list()).includes("build")) await terminals.open("build");
await terminals.send("build", "npm test", "Enter");
const recent = await terminals.read("build", 80);
```

A new client with the same scope can read the same shell after the app restarts. Use `attach(name)` for the argv of an interactive client. Call `close(name)` to end the session. Power loss ends the process. Keep an external record of completed work when recovery matters.

## Run a remote command

`new SshMachine({ host: "studio" })` uses the system OpenSSH client and a configured host alias. Set `config` for a specific client configuration file. Set up keys and verify the host fingerprint before connecting. The client uses batch mode and requires a known host. Only pass authorized shell commands to `exec(command, signal)`. It resolves with standard output and error on success. A failed command rejects. Disconnecting cannot guarantee a remote process has stopped.

`await machine.forward(3000)` binds an ephemeral local loopback port. A connection to that port reaches port 3000 on the remote loopback interface. The SSH connection opens on first use. Call `close()` on the returned handle to release the listener and connected sockets.

## Use a remote workspace

Use `machine.environment("/srv/project")` for a trusted POSIX machine with Node.js `>=22.19.0 <26 || >=26.15.1` on its noninteractive SSH path. Create the directory first. tome sends its bundled Node worker over the verified connection. The remote host needs no extra tome installation.

```ts
import { SshMachine } from "@tome/environments/node";
import { BACKGROUND_CONTEXT } from "@tome/spine/context";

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

The returned `ExecutionEnv` runs file operations, readers, search, watchers and commands on that machine. The working directory sets the starting path. The remote account controls access. Use a dedicated account for untrusted projects. Only connect to trusted machines. A disconnect or worker pipe error ends pending calls and invalidates open handles. Reopen handles on the next connection. The worker never replays a command on reconnect. A watch observer can start a new watch from its failure handler. An exception in a watch observer leaves unrelated requests running. Throwing from a command’s `onOutput` requests cancellation and stops further output for that command.

If you cancel a request after dispatch, the client waits up to 1.5 seconds for the worker's result. A completed write can still report success. If the timer expires, the call returns `aborted` and the client ignores late replies. The remote outcome remains unknown. Check the remote state before retrying a write or command after a timeout or disconnect.

The client checks each reply against the requested operation. It rejects a nonnumeric exit code, an invalid directory entry or a handle returned for a different request. An invalid success reply produces a file or execution error. The remote action may already have taken effect.

For a human-operated terminal, `machine.terminal("/srv/project")` returns an argument list beginning with `ssh`. Run it directly in a PTY without a local shell. If the remote folder cannot be opened, the session exits. The terminal uses the remote account’s permissions and shell.

Pass `{ tmuxSession: "project_42" }` as the second argument to start or reconnect to a named session on a host with tmux. tome selects a dedicated tmux server named `tome-<session>` for each name. Reuse the same name after reconnecting. Give each workspace its own name. An existing session keeps its working directory. Detach to leave programs running, or exit the last shell to end the session. Processes cannot survive a remote reboot through tmux alone.
