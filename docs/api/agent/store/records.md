# `@tome/agent/store/records`

[Package reference](../README.md)

Source: [`packages/agent/src/store/submission-admission.ts`](../../../../packages/agent/src/store/submission-admission.ts).

56 named exports. Runtime marks a JavaScript value. Type marks a type declaration or a type-only binding.

| Export | Availability | Kind | Declaration |
| --- | --- | --- | --- |
| [`ForkLink`](../../declarations/agent/store/fork-history.md#symbol-forklink) | type | interface | `ForkLink` |
| [`HistorySegment`](../../declarations/agent/store/fork-history.md#symbol-historysegment) | type | interface | `HistorySegment` |
| [`addUsage`](../../declarations/agent/store/submission-admission.md#symbol-addusage) | runtime | function | `addUsage` |
| [`admitNewSubmission`](../../declarations/agent/store/submission-admission.md#symbol-admitnewsubmission) | runtime | function | `admitNewSubmission` |
| [`blocksContinuation`](../../declarations/agent/store/submission-admission.md#symbol-blockscontinuation) | runtime | function | `blocksContinuation` |
| [`buildInputEntry`](../../declarations/agent/store/submission-admission.md#symbol-buildinputentry) | runtime | function | `buildInputEntry` |
| [`captureDocumentPage`](../../declarations/agent/documents/document-records.md#symbol-capturedocumentpage) | runtime | function | `captureDocumentPage` |
| [`captureDocumentSelection`](../../declarations/agent/documents/document-selection.md#symbol-capturedocumentselection) | runtime | function | `captureDocumentSelection` |
| [`captureSignalTargets`](../../declarations/agent/store/record-validation.md#symbol-capturesignaltargets) | runtime | function | `captureSignalTargets` |
| [`captureStateOptions`](../../declarations/agent/store/record-validation.md#symbol-capturestateoptions) | runtime | function | `captureStateOptions` |
| [`checkedBody`](../../declarations/agent/documents/document-records.md#symbol-checkedbody) | runtime | function | `checkedBody` |
| [`checkedSequence`](../../declarations/agent/documents/document-records.md#symbol-checkedsequence) | runtime | function | `checkedSequence` |
| [`cloneJson`](../../declarations/kit/json.md#symbol-clonejson) | runtime | function | `cloneJson` |
| [`compareDocumentValues`](../../declarations/agent/documents/document-selection.md#symbol-comparedocumentvalues) | runtime | function | `compareDocumentValues` |
| [`copyMetadata`](../../declarations/agent/store/record-validation.md#symbol-copymetadata) | runtime | function | `copyMetadata` |
| [`documentFilter`](../../declarations/agent/documents/document-selection.md#symbol-documentfilter) | runtime | function | `documentFilter` |
| [`documentKey`](../../declarations/agent/documents/document-records.md#symbol-documentkey) | runtime | function | `documentKey` |
| [`documentOrdering`](../../declarations/agent/documents/document-selection.md#symbol-documentordering) | runtime | function | `documentOrdering` |
| [`documentReader`](../../declarations/agent/documents/document-records.md#symbol-documentreader) | runtime | function | `documentReader` |
| [`documentScalarRank`](../../declarations/agent/documents/document-selection.md#symbol-documentscalarrank) | runtime | function | `documentScalarRank` |
| [`documentScopeId`](../../declarations/agent/documents/document-records.md#symbol-documentscopeid) | runtime | function | `documentScopeId` |
| [`duplicateAdmission`](../../declarations/agent/store/submission-admission.md#symbol-duplicateadmission) | runtime | function | `duplicateAdmission` |
| [`entryBindings`](../../declarations/agent/store/submission-admission.md#symbol-entrybindings) | runtime | function | `entryBindings` |
| [`isStaleHead`](../../declarations/agent/store/submission-admission.md#symbol-isstalehead) | runtime | function | `isStaleHead` |
| [`isStaleWrite`](../../declarations/agent/store/submission-admission.md#symbol-isstalewrite) | runtime | function | `isStaleWrite` |
| [`isStaleWriteTx`](../../declarations/agent/store/submission-admission.md#symbol-isstalewritetx) | runtime | function | `isStaleWriteTx` |
| [`matchesDocument`](../../declarations/agent/documents/document-records.md#symbol-matchesdocument) | runtime | function | `matchesDocument` |
| [`materializeEntry`](../../declarations/agent/store/submission-admission.md#symbol-materializeentry) | runtime | function | `materializeEntry` |
| [`nextChainedRunId`](../../declarations/agent/store/submission-admission.md#symbol-nextchainedrunid) | runtime | function | `nextChainedRunId` |
| [`parseActiveRun`](../../declarations/agent/store/record-validation.md#symbol-parseactiverun) | runtime | function | `parseActiveRun` |
| [`parseAppendedEntries`](../../declarations/agent/store/history-validation.md#symbol-parseappendedentries) | runtime | function | `parseAppendedEntries` |
| [`parseDrainResult`](../../declarations/agent/store/submission-validation.md#symbol-parsedrainresult) | runtime | function | `parseDrainResult` |
| [`parseEntryEdits`](../../declarations/agent/store/history-validation.md#symbol-parseentryedits) | runtime | function | `parseEntryEdits` |
| [`parseEntryMessages`](../../declarations/agent/store/history-validation.md#symbol-parseentrymessages) | runtime | function | `parseEntryMessages` |
| [`parseProgress`](../../declarations/agent/store/history-validation.md#symbol-parseprogress) | runtime | function | `parseProgress` |
| [`parseSettleResult`](../../declarations/agent/store/submission-validation.md#symbol-parsesettleresult) | runtime | function | `parseSettleResult` |
| [`parseUsage`](../../declarations/agent/store/record-validation.md#symbol-parseusage) | runtime | function | `parseUsage` |
| [`planQueuedInputs`](../../declarations/agent/store/submission-admission.md#symbol-planqueuedinputs) | runtime | function | `planQueuedInputs` |
| [`readForkDocuments`](../../declarations/agent/documents/fork-documents.md#symbol-readforkdocuments) | runtime | function | `readForkDocuments` |
| [`readForkHistory`](../../declarations/agent/store/fork-history.md#symbol-readforkhistory) | runtime | function | `readForkHistory` |
| [`readForkPolicy`](../../declarations/agent/store/record-validation.md#symbol-readforkpolicy) | runtime | function | `readForkPolicy` |
| [`readRecordCursor`](../../declarations/agent/store/record-page.md#symbol-readrecordcursor) | runtime | function | `readRecordCursor` |
| [`readSubmission`](../../declarations/agent/store/submission-validation.md#symbol-readsubmission) | runtime | function | `readSubmission` |
| [`recordPage`](../../declarations/agent/store/record-page.md#symbol-recordpage) | runtime | function | `recordPage` |
| [`recordPageSize`](../../declarations/agent/store/record-page.md#symbol-recordpagesize) | runtime | function | `recordPageSize` |
| [`recordTimestamp`](../../declarations/agent/store/submission-admission.md#symbol-recordtimestamp) | runtime | function | `recordTimestamp` |
| [`selectQueuedInputs`](../../declarations/agent/store/submission-admission.md#symbol-selectqueuedinputs) | runtime | function | `selectQueuedInputs` |
| [`snapshotAppend`](../../declarations/agent/store/submission-admission.md#symbol-snapshotappend) | runtime | function | `snapshotAppend` |
| [`snapshotProgress`](../../declarations/agent/store/history-validation.md#symbol-snapshotprogress) | runtime | function | `snapshotProgress` |
| [`submissionFields`](../../declarations/agent/store/submission-admission.md#symbol-submissionfields) | runtime | function | `submissionFields` |
| [`submissionStateStore`](../../declarations/agent/store/submission-admission.md#symbol-submissionstatestore) | runtime | function | `submissionStateStore` |
| [`validateProgressAddress`](../../declarations/agent/store/record-validation.md#symbol-validateprogressaddress) | runtime | function | `validateProgressAddress` |
| [`validateSignalAddress`](../../declarations/agent/store/record-validation.md#symbol-validatesignaladdress) | runtime | function | `validateSignalAddress` |
| [`validateStorageKey`](../../declarations/agent/conversations/record-ids.md#symbol-validatestoragekey) | runtime | function | `validateStorageKey` |
| [`validateSubmissionDraft`](../../declarations/agent/store/submission-admission.md#symbol-validatesubmissiondraft) | runtime | function | `validateSubmissionDraft` |
| [`validateSubmissionNotify`](../../declarations/agent/store/submission-admission.md#symbol-validatesubmissionnotify) | runtime | function | `validateSubmissionNotify` |
