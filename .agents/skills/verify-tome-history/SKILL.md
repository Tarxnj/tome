---

name: verify-tome-history
description: Use when changing conversation entry allocation, memory snapshots, fork visibility, pagination, task dependencies or graph cancellation in tome.
---

Run the following from the repository root with dependencies available.

```sh
npm run test:framework -- packages/agent/test/memory-history.test.ts packages/agent/test/subagents-and-task-graph.test.ts
```

In `packages/agent/src/store/memory-conversation-store.ts`, committed conversation and entry IDs must match their one-based positions. Conversation pages start after the last returned ID and only offer another cursor when a matching row remains. Reentrant writes cannot reuse staged IDs. Entry records stay private and immutable, and snapshots copy the array boundaries. A child sees only the prefix that ends at its fork. Every older fork also limits that prefix. Scan bounds include both ends and a cursor excludes the previous result.

The history test enumerates every sequence of up to five appends or valid forks starting with one empty conversation. Its independent model copies each visible prefix. It compares lookup, latest entry, alternating head markers and single-entry pages in both directions. Separate tests cover rollback, reentrant creation, owner filters and detached values. If a trace fails, compare the copied prefix with the first differing ID before changing the model.

In `packages/agent/src/subagents/task-graph.ts`, validation must order each dependency before its consumer or reject a cycle. The graph test tries all 4,096 directed graphs without self-edges on four labeled nodes. It independently finds nodes with satisfied dependencies. Also check the single-node loop, 15,000-node chain, reserved names and cancellation tests. These checks cover the selected operations and bounds. SQL concurrency, external side effects and host crashes require their own suites.

The last checked source hashes follow. After changes, compare the implementation and the test model, rerun the checks, and record new hashes or a commit only after confirming the contract. In a disposable copy, change the inclusive fork cutoff to exclusive and verify the history test fails. Skipping the cycle check for one back edge should fail the graph test. Discard the mutations and rerun the unmodified sources.

```text
ec5711bb85a46d1a00aad57fb2ea769126cf39c8122da737ff3e1c71f087da5a  packages/agent/src/store/memory-conversation-store.ts
96f15eae4237e004f839c81147acd9ee1da6f3647ed30170b77026592f759d79  packages/agent/src/subagents/task-graph.ts
```
