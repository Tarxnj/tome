# Recovery at seven interrupted steps

Run the replay checks from the repository root after building the packages.

```sh
npm run test:framework -- packages/engine-sqlite/test/run-boundary-upgrade.test.ts
```

Each fixture records a workflow interrupted at a particular point. The captures came from an internal `0.1.0-rc.1` build at commit `0f5eabcca5394a684bd6c803a4fbdcf97bae22c0`. The original agent archive had SHA-256 `ca354ae5c032eb0c24b804b596987671805edd8758156ae2e5558b3f52dab70b`. Package names, SQL identifiers and workflow names in the fixtures use the current tome namespace. The version and commit identify the historical behavior. This test does not open databases from other namespaces.

The [upgrade test](../../run-boundary-upgrade.test.ts) rebuilds a temporary database from each schema and its rows, then resumes the work using the current runtime. It covers both outcomes of `on-yield`, a continuation appended before its journal acknowledgement, a queued input and a reset at `drain-final`, a saved `settle` before child dispatch and a saved `settle:chain-next` after child creation.

The last two snapshots include a completed inline `afterRun` callback. Recovery must skip that callback for the parent and still invoke it for the child. A reset leaves no parent answer, so it receives no callback. Runs without `answerBoundaryVersion` use the original protocol and child input shape. New submissions use version 2. These checks cover those seven transitions only.
