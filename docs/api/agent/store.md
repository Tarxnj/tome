# `@tome/agent/store`

[Package reference](README.md)

Source: [`packages/agent/src/store/index.ts`](../../../packages/agent/src/store/index.ts).

43 named exports. Runtime marks a JavaScript value. Type marks a type declaration or a type-only binding.

| Export | Availability | Kind | Declaration |
| --- | --- | --- | --- |
| [`AdmitOptions`](../declarations/agent/store/conversation-store.md#symbol-admitoptions) | type | type | `AdmitOptions` |
| [`AdmitResult`](../declarations/agent/store/conversation-store.md#symbol-admitresult) | type | type | `AdmitResult` |
| [`AppendEntriesOptions`](../declarations/agent/store/conversation-store.md#symbol-appendentriesoptions) | type | type | `AppendEntriesOptions` |
| [`ArchivedConversation`](../declarations/agent/store/archive.md#symbol-archivedconversation) | type | type | `ArchivedConversation` |
| [`ArchivedConversationState`](../declarations/agent/store/archive.md#symbol-archivedconversationstate) | type | type | `ArchivedConversationState` |
| [`ConversationCopy`](../declarations/agent/store/offline-conversation.md#symbol-conversationcopy) | type | type | `ConversationCopy` |
| [`ConversationHistory`](../declarations/agent/store/offline-conversation.md#symbol-conversationhistory) | type | interface | `ConversationHistory` |
| [`ConversationHistoryOptions`](../declarations/agent/store/offline-conversation.md#symbol-conversationhistoryoptions) | type | type | `ConversationHistoryOptions` |
| [`ConversationReadStore`](../declarations/agent/store/conversation-store.md#symbol-conversationreadstore) | type | type | `ConversationReadStore` |
| [`ConversationStore`](../declarations/agent/store/conversation-store.md#symbol-conversationstore) | type | interface | `ConversationStore` |
| [`ConversationTransaction`](../declarations/agent/store/conversation-store.md#symbol-conversationtransaction) | type | type | `ConversationTransaction` |
| [`ConversationTranscript`](../declarations/agent/store/conversation-transcript.md#symbol-conversationtranscript) | type | interface | `ConversationTranscript` |
| [`CreateConversationOptions`](../declarations/agent/store/conversation-store.md#symbol-createconversationoptions) | type | type | `CreateConversationOptions` |
| [`DrainBoundaryOptions`](../declarations/agent/store/conversation-store.md#symbol-drainboundaryoptions) | type | type | `DrainBoundaryOptions` |
| [`DrainBoundaryResult`](../declarations/agent/store/conversation-store.md#symbol-drainboundaryresult) | type | type | `DrainBoundaryResult` |
| [`ExportConversationStoreOptions`](../declarations/agent/store/archive.md#symbol-exportconversationstoreoptions) | type | type | `ExportConversationStoreOptions` |
| [`ImportConversationStoreOptions`](../declarations/agent/store/archive.md#symbol-importconversationstoreoptions) | type | type | `ImportConversationStoreOptions` |
| [`ImportConversationStoreResult`](../declarations/agent/store/archive.md#symbol-importconversationstoreresult) | type | type | `ImportConversationStoreResult` |
| [`MemoryConversationStore`](../declarations/agent/store/memory-conversation-store.md#symbol-memoryconversationstore) | runtime, type | class | `MemoryConversationStore` |
| [`SettleRunOptions`](../declarations/agent/store/conversation-store.md#symbol-settlerunoptions) | type | type | `SettleRunOptions` |
| [`SettleRunResult`](../declarations/agent/store/conversation-store.md#symbol-settlerunresult) | type | type | `SettleRunResult` |
| [`SignalBufferOutcome`](../declarations/agent/store/conversation-store.md#symbol-signalbufferoutcome) | type | type | `SignalBufferOutcome` |
| [`SqliteConversationStore`](../declarations/agent/store/sqlite/conversation-store.md#symbol-sqliteconversationstore) | runtime, type | class | `SqliteConversationStore` |
| [`SqliteStoreOptions`](../declarations/agent/store/sqlite/conversation-store.md#symbol-sqlitestoreoptions) | type | type | `SqliteStoreOptions` |
| [`StateMemo`](../declarations/agent/store/conversation-store.md#symbol-statememo) | type | type | `StateMemo` |
| [`StateMemoResult`](../declarations/agent/store/conversation-store.md#symbol-statememoresult) | type | type | `StateMemoResult` |
| [`StateReadOptions`](../declarations/agent/store/conversation-store.md#symbol-statereadoptions) | type | type | `StateReadOptions` |
| [`StateUpdater`](../declarations/agent/store/conversation-store.md#symbol-stateupdater) | type | type | `StateUpdater` |
| [`StateWriteOptions`](../declarations/agent/store/conversation-store.md#symbol-statewriteoptions) | type | type | `StateWriteOptions` |
| [`SubmissionStateStore`](../declarations/agent/store/conversation-store.md#symbol-submissionstatestore) | type | type | `SubmissionStateStore` |
| [`TOME_STORE_ARCHIVE_FORMAT`](../declarations/agent/store/archive.md#symbol-tome_store_archive_format) | runtime | value | `TOME_STORE_ARCHIVE_FORMAT` |
| [`TomeStoreArchiveV1`](../declarations/agent/store/archive.md#symbol-tomestorearchivev1) | type | type | `TomeStoreArchiveV1` |
| [`TranscriptCursor`](../declarations/agent/store/conversation-transcript.md#symbol-transcriptcursor) | type | type | `TranscriptCursor` |
| [`TranscriptTurn`](../declarations/agent/store/conversation-transcript.md#symbol-transcriptturn) | type | type | `TranscriptTurn` |
| [`computeArchiveChecksum`](../declarations/agent/store/archive.md#symbol-computearchivechecksum) | runtime | function | `computeArchiveChecksum` |
| [`exportConversationStore`](../declarations/agent/store/archive.md#symbol-exportconversationstore) | runtime | function | `exportConversationStore` |
| [`importConversationStore`](../declarations/agent/store/archive.md#symbol-importconversationstore) | runtime | function | `importConversationStore` |
| [`openConversationHistory`](../declarations/agent/store/offline-conversation.md#symbol-openconversationhistory) | runtime | function | `openConversationHistory` |
| [`openConversationTranscript`](../declarations/agent/store/conversation-transcript.md#symbol-openconversationtranscript) | runtime | function | `openConversationTranscript` |
| [`parseStoreArchive`](../declarations/agent/store/archive.md#symbol-parsestorearchive) | runtime | function | `parseStoreArchive` |
| [`parseStoreArchiveJsonl`](../declarations/agent/store/archive.md#symbol-parsestorearchivejsonl) | runtime | function | `parseStoreArchiveJsonl` |
| [`serializeStoreArchive`](../declarations/agent/store/archive.md#symbol-serializestorearchive) | runtime | function | `serializeStoreArchive` |
| [`serializeStoreArchiveJsonl`](../declarations/agent/store/archive.md#symbol-serializestorearchivejsonl) | runtime | function | `serializeStoreArchiveJsonl` |
