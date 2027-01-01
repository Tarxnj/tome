# Working on tome

Start at the repository root. Use the npm workspaces and the root lockfile. Check the working tree before editing so you preserve changes made by others.

## Find the owner of a change

- For an app change, open the [feature index](apps/workspace/docs/source-layout.md#feature-index). Keep the request schema, server handler, view and tests with the feature under `apps/workspace/plugins/`.
- For reusable behavior, use the [framework map](docs/layout.md). Packages under `packages/` must work in a separate application. Keep imports from the workspace out of them.
- For shared state, database adapters or client synchronization, start in [kit](packages/kit/README.md). For workflow execution, checkpoints and engine factories, start in [core](packages/core/README.md). Keep workspace credentials, routes and access decisions in the app.
- For an extension, [choose the extension point](docs/layout.md#choose-an-extension-point). A [plugin definition](packages/kit/src/host/plugins.ts) declares behavior. The [host](packages/kit/src/host/index.ts) coordinates changes. A [service](packages/kit/src/host/plugin-service.ts) runs one revision and drains requests when it closes.
- For a bug, follow one request from the caller to the code that owns the state. Check the reader, writer and failure path before changing a shared contract.

## Keep the change small

1. Reproduce the problem in the nearest behavior test. Verify that the test fails for the expected reason.
2. Use a domain name for each file and exported symbol. Follow [file and type conventions](docs/layout.md#naming-files-and-types). Prefer a named export and a type-only import when the name has no runtime use.
3. Validate external data at the boundary. Derive types from existing schemas. Model mutually exclusive states with a discriminated union. Check a value before narrowing it.
4. When replacing an internal API, migrate callers, tests and examples together. Check package exports before removing an entry point. Preserve saved data and stable identifiers across upgrades.
5. For durable work, test a restart between accepting the request and returning the result. Check for duplicate side effects. For permission changes, test a denied request on the host.
6. Update the relevant guide and spec with observable behavior. Run `npm run docs:api` when public framework declarations change. Review the generated diff.

## Verify from the repository root

Run `npm ci` for a clean checkout. Run `npm run build` before testing the app against the framework. Both `npm run verify` and `npm run test:browser` rebuild package output. Run them one at a time in a checkout. Use separate checkouts for concurrent builds, coverage and desktop update tests.

| Change                                       | Checks                                                                                                            |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| A single framework behavior                  | Run `npm run test:framework -- packages/agent/test/hot-reload.test.ts` with the affected test path.               |
| An app feature                               | Run `npm run test:app`. For UI changes, also run `npm run test:app:browser` and `npm run test:webkit`.            |
| A request across worker or plugin boundaries | Test the real caller and callee. Close one side before it finishes. Check the pending request, cleanup and retry. |
| Offline browser storage                      | Run `npm run test:browser`.                                                                                       |
| Package surface                              | Run `npm run pack -- release/package` followed by `npm run verify:packages -- release/package`.                   |
| Integrated change                            | Run `npm run verify` for lint, build, type checks, documentation checks and tests.                                |

For memory history, forks or task dependencies, follow the [history and task graph checks](.agents/skills/verify-tome-history/SKILL.md). `npm run check:packages` flags changes to the five files in that guide. Repeat the regression checks before updating the hashes.

Run `npm run test:evals` for policy, history or agent behavior changes. For storage, scheduling and retention work, run `npm run test:reliability` after building. The [recovery checks](docs/install.md#memory-and-recovery-tests) explain how to run the PostgreSQL interruption test against a disposable cluster.

Use [local verification](apps/workspace/docs/local-verification.md) for browser prerequisites and device checks. Use disposable data for installation, recovery and removal tests. Report what ran, what failed and which scenarios still need a device or account.
