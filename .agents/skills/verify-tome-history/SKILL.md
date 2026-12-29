---

name: verify-tome-history
description: Use when changing conversation entry allocation, memory snapshots, fork visibility, pagination, task dependencies or graph cancellation in tome.
---

Run the following from the repository root with dependencies available.

```sh
npm run test:framework -- packages/agent/test/memory-history.test.ts packages/agent/test/subagents-and-task-graph.test.ts
```

In `packages/agent/src/store/memory-conversation-store.ts` and `packages/agent/src/store/memory-records.ts`, committed conversation and entry IDs must match their one-based positions. Conversation pages start after the last returned ID and only offer another cursor when a matching row remains. Reentrant writes cannot reuse staged IDs. Entry records stay private and immutable, and snapshots copy the array boundaries. A child sees only the prefix that ends at its fork. Every older fork also limits that prefix. Scan bounds include both ends and a cursor excludes the previous result.

The history test enumerates every sequence of up to five appends or valid forks starting with one empty conversation. That gives 314 histories including the empty one. Its independent model copies each visible prefix. It compares lookup, latest entry, alternating head markers and single-entry pages in both directions. Separate tests cover rollback, reentrant creation, owner filters and detached values. If a trace fails, compare the copied prefix with the first differing ID before changing the model.

In `packages/agent/src/subagents/task-graph.ts`, validation must order each dependency before its consumer or reject a cycle. The graph test tries all 4,096 directed graphs without self-edges on four labeled nodes. It independently finds nodes with satisfied dependencies. Also check the single-node loop, 15,000-node chain, reserved names and cancellation tests. These checks cover the selected operations and bounds. SQL concurrency, external side effects and host crashes require their own suites.

## Check that the tests detect regressions

Use a disposable checkout. Apply each change separately and restore the original file after each run.

1. In `MemoryRecords.visibleEntry`, reject the entry at the fork by changing `id > current.forkAtEntryId` to `id >= current.forkAtEntryId`. The copied-history test must fail.
2. In `MemoryRecords.visitHistory`, replace the minimum upper bound with the current fork ID. The same test must catch entries outside the requested range.
3. In `MemoryConversationStore.scanEntries`, stop descending as soon as `remaining` reaches zero. The test must catch a missing next page.
4. In `validateTaskGraph`, insert `if (dep === "a") continue;` inside the `visiting.has(dep)` branch. The four-node test must catch an accepted cycle. Changing the branch condition alone can revisit the same cycle from another node.
5. In `MemoryRecords.commitEntries`, remove the revision check. The test with a memo builder that appends during staging must detect the duplicate entry ID.

Rerun both test files with the original code. Compare the independent models with the implementation before refreshing any changed hashes. Run `npm run check:packages` to check all five snapshots. On Linux you can also check them directly from the repository root.

```sh
sed -n '/^[a-f0-9]\{64\}  packages\//p' .agents/skills/verify-tome-history/SKILL.md | sha256sum -c -
```

```text
109fc6f49fccf934c487ab6819d1a671900763fd155bc2c94908de0ea4597bda  packages/agent/src/store/memory-conversation-store.ts
89094edd91674f6a1f02dcfb5e8314a2628edda4883fe4bfa6b595365f0edee3  packages/agent/src/store/memory-records.ts
80df859e184b2cd3776b278c25857856ba3be938f7e9e1a90c0766eaac1b2c26  packages/agent/src/subagents/task-graph.ts
037edb1aa7667538d70a462fc82e3e77ea5c2130a28732b835996200ed57bcb4  packages/agent/test/memory-history.test.ts
657fc91af444b5e6af471d4f9b55d853cb140bda9c7a76222ac3b809be6b711b  packages/agent/test/subagents-and-task-graph.test.ts
```
