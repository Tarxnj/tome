# tome browser runtime

`@tome/browser` runs the agent, conversation store and durable SQLite engine in a dedicated worker. SQLite/WASM uses the origin private file system (OPFS) by default. You can select IndexedDB for a small database. A Web Lock gives one worker exclusive access to each storage type and database name until close or worker termination. Another owner receives `BrowserDatabaseBusyError`. Set `lock: "wait"` to wait.

## Install and choose an entry

Use a tome workspace or local release tarballs in an application bundle. This package installs its tome runtime dependencies and the pinned `@sqlite.org/sqlite-wasm` module. It has no optional npm dependencies. Persistence requires a dedicated browser worker on a secure origin with Web Locks and either OPFS synchronous access handles or IndexedDB. Launch the worker from your page.

| Entry point            | Use                                                                                     |
| ---------------------- | --------------------------------------------------------------------------------------- |
| `@tome/browser`        | Open the database, conversation store, engine, and runtime with `openBrowserRuntime()`. |
| `@tome/browser/sqlite` | Open only the database with `openOpfsSqlite()` or `openIndexedDbSqlite()`.              |
| `@tome/browser/voice`  | Start a voice call on the page with `openVoiceCall()`.                                  |

Initialize the pinned `@sqlite.org/sqlite-wasm` module in your worker, then pass its result to the host. Bundle the package with the worker and serve `sqlite3.wasm` beside the worker script. For offline use, cache both assets together. The browser acceptance test uses this layout.

```ts
// app.worker.ts
import initSQLite from "@sqlite.org/sqlite-wasm";
import { openBrowserRuntime } from "@tome/browser";
import { createModels, fauxProvider, fauxAssistantMessage } from "@tome/ai";

const scripted = fauxProvider();
scripted.setResponses([fauxAssistantMessage("Hello from this browser.")]);
const models = createModels();
models.setProvider(scripted.provider);
const model = scripted.getModel();

const host = await openBrowserRuntime({
	name: "my-application",
	sqlite: await initSQLite(),
	runtime: { models },
});
try {
	const conversation = await host.runtime.createConversation({
		agent: { model: { provider: model.provider, modelId: model.id } },
	});
	const result = await conversation.prompt("Hello");
	// Your application owns page/worker messages and renders result.
} finally {
	await host.close();
}
```

`name` is a stable origin-local database name of 1 to 100 letters, digits, dots, underscores, or hyphens. Reuse it to reopen saved data. `lock` defaults to `"reject"`; pass `"wait"` and an optional `signal` to wait cancellably for ownership. After open, aborting that signal does not close the host. Await `host.close()` to release the runtime, database, and lock. Set engine options through `engine`; pass normal agent configuration through `runtime`. The host supplies and owns its store and engine.

## Choose storage

`openOpfsSqlite(sqlite, { name })` is also available from `@tome/browser/sqlite` for applications that compose the engine and store themselves. Reuse that database object for components that need the same transaction order. Its transactions roll back on failure, serialize reads with writes, and reject expired transaction handles. If SQLite rolls back during a statement, the transaction rejects further commands. If rollback itself fails, close and reopen the database before continuing. Operations acknowledged before an abrupt worker termination are reopened from OPFS.

Pass `storage: "indexeddb"` to `openBrowserRuntime` to use IndexedDB. To supply only storage, call `openIndexedDbSqlite(sqlite, { name })`. Web Locks and a dedicated worker are still required. The two stores have separate namespaces. Switching storage opens a different database even when the name matches. There is no automatic fallback, migration or synchronization.

IndexedDB holds the serialized SQLite database in 64 KiB blocks. A successful write waits for a strict IndexedDB transaction containing changed blocks and size metadata. SQLite runs in memory. Read-only transactions skip the snapshot copy. Comparing a new snapshot requires room for the previous and current images. Prefer OPFS for large or frequently updated databases.

Use `db.transaction` to group writes. If a later statement in a plain `exec` batch fails, earlier committed statements can survive. If IndexedDB disconnects, the current transaction rejects further commands and queued callbacks cannot start. After a quota error, storage disconnect or failed snapshot write, close and reopen the database. A malformed or incomplete database fails to open. Recover from a known copy before discarding it.

Run workflows and extensions in the owning worker. Functions, AbortSignals and model objects remain in that worker. A page communicates with application-defined messages; this package does not serialize arbitrary JavaScript closures. A second tab can request data from the owner through your application's transport or wait for ownership. It cannot bypass the writer lock to open a competing connection.

For portable cancellation cleanup, use the explicit scope:

```ts
import { withCleanup } from "@tome/agent/engine";

try {
	await ctx.waitForSignal("approve", [{ signal: "approve", key: "request-1" }]);
} finally {
	await withCleanup(ctx, async (cleanup) => {
		await cleanup.step("release", "releaseResource", null);
	});
}
```

Use `cleanup` for every protected operation, including after `await`. An overlapping branch using the original `ctx` remains cancellable. Cleanup still aborts on engine close and lease loss. Node retains the old `ctx.nonCancellable(() => ctx.step(...))` ambient callback behavior. Hosts without native async context reject that callback-only form; built-in workflows use the portable form. External engines may implement `withCleanup`; the helper falls back to their existing `nonCancellable` semantics when absent.

Use HTTPS or a trustworthy loopback origin. Cache the application shell, worker module and SQLite/WASM assets as one version before expecting offline reopen. The package does not automatically cache application assets, keep a closed browser running, supply filesystem or shell tools, or download a language model. The included deterministic provider proves the agent/tool loop independently of credentials; real offline inference requires its own cached model/runtime and acceptance.

From the repository, run `npm run test:browser` with Chromium, ChromeDriver and Python 3 on PATH. It builds and packs the packages, installs those tarballs in an isolated consumer, bundles public installed imports, stops the origin server, forces the browser offline, then checks transaction rollback, byte/int64 bindings, scoped cancellation, writer exclusion, parked-tool recovery after unclean reload and a completed deterministic agent interaction. The check matches each completed engine and conversation store case by name against the current conformance suites. Missing, duplicate or unexpected cases fail the run. Evidence, tarball hashes and an esbuild metafile proving tome inputs come from the installed consumer are saved under `work/browser-acceptance/`. Git metadata is optional: source-archive runs record a null commit instead of requiring a repository. The only assertion shim is a labeled test-only Chai adapter for the shipped conformance helpers; production runtime imports use no Node shim.

The fixture also commits a typed keyed conversation document, starts a supervised parent with a child waiting for approval, and creates a document owned by that child. It kills the worker and reopens offline. Public document and task-tree watchers must recover the committed values with continuous cursors. After approval, a public terminal task-tree notification must expose the retired task document, and its old handle must reject writes. A further reopen checks that the approved document and retirement remain durable.

Run `npm run test:browser` at the repository root to exercise both stores in Chromium with Web Locks. Storage eviction, other browser engines, device/power loss and exactly-once remote side effects require separate evidence. Keep remote effects idempotent at their own boundary.

## Diagnose startup failures

In a private window, the browser can expose OPFS but reject `await navigator.storage.getDirectory()`. Try that call in the same worker and browser profile. To reopen an existing database, use the original profile, origin and storage option. Choosing `storage: "indexeddb"` opens a separate database. Private sessions can discard their data when the window closes.

For `BrowserDatabaseBusyError`, close the existing owner or wait for its lock. If opening or closing SQLite fails and pausing the virtual file system also fails, inspect both causes in `AggregateError.errors`. The worker keeps the lock until it exits. Stop that worker before you retry. A closed tab releases ownership but does not supply an application transport to the next tab. For an OPFS startup error, check the worker context, secure origin, Web Locks, storage permissions, and SQLite/WASM asset URLs. Offline reopen also requires your application and WASM assets to be cached before the network disappears.

The tarball includes exact [runtime options](dist/index.d.ts), [database options](dist/sqlite.d.ts), and the [public API reference](../../docs/api/browser/README.md). The repository's [example catalog](../../examples/README.md) identifies the browser acceptance command separately from Node examples.

## Voice calls

When you supply a transcriber, `finishUtterance()` includes the final partial microphone block. Muting or playing a reply discards unfinished input, including samples still in transit from the microphone. Unmuting starts with fresh audio.

In a source checkout, run `npm run build` before bundling `@tome/browser/voice`. This entry point uses the compiled module even when the bundler prefers source imports. The browser loads `microphone-worklet.js` as JavaScript. Keep that file beside `voice.js` if you copy the modules yourself.

The independent `@tome/browser/voice` entry point captures microphone audio, recognizes successive utterances, mutes input during spoken replies, and releases the microphone when the call ends. Use a secure origin and obtain permission before recording. An exposed browser recognition API can still fail. Report the error, close the call and offer another attempt or a host transcriber. It runs on the browser main thread. The browser persistence entry point runs in a dedicated worker. See the [voice integration example](../../docs/building-an-agent.md#accept-spoken-requests).

`openVoiceCall` plays replies through the device by default. To provide your own player, pass `playReply(text, signal)` and resolve its promise when the audio finishes. Stop playback on abort. Use `onPlaybackError` to keep the text visible if speech fails. A lost microphone or failure to restart recognition after unmuting or playback ends capture through `onError`. When you supply a transcriber, a failed transcription or a fourth utterance while three are pending also ends the call. Start a new call once the transcriber is available. Browser speech recognition queues final text results in order and has no audio upload queue. If you cancel during setup, `openVoiceCall` rejects with the abort reason immediately. A browser permission prompt can stay open. If the browser grants access later, tome stops the new microphone tracks without starting a call. Calling `setMuted(false)` while already listening preserves the current utterance. Closing the call discards queued audio and ignores any later transcription result. The host decides how to transcribe audio, produce speech and retain transcripts.
