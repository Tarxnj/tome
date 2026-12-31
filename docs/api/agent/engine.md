# `@tome/agent/engine`

[Package reference](README.md)

Source: [`packages/agent/src/engine/index.ts`](../../../packages/agent/src/engine/index.ts).

67 named exports. Runtime marks a JavaScript value. Type marks a type declaration or a type-only binding.

| Export | Availability | Kind | Declaration |
| --- | --- | --- | --- |
| [`ActivityContext`](../declarations/core/engine/durable-engine.md#symbol-activitycontext) | type | interface | `ActivityContext` |
| [`ActivityHandler`](../declarations/core/engine/durable-engine.md#symbol-activityhandler) | type | type | `ActivityHandler` |
| [`ActivityInput`](../declarations/core/engine/durable-engine.md#symbol-activityinput) | type | type | `ActivityInput` |
| [`ActivityMap`](../declarations/core/engine/durable-engine.md#symbol-activitymap) | type | type | `ActivityMap` |
| [`ActivityOutput`](../declarations/core/engine/durable-engine.md#symbol-activityoutput) | type | type | `ActivityOutput` |
| [`CheckpointPhase`](../declarations/core/engine/checkpoint-task.md#symbol-checkpointphase) | type | type | `CheckpointPhase` |
| [`CheckpointPhaseContext`](../declarations/core/engine/checkpoint-task.md#symbol-checkpointphasecontext) | type | type | `CheckpointPhaseContext` |
| [`CheckpointPhaseHandlers`](../declarations/core/engine/checkpoint-task.md#symbol-checkpointphasehandlers) | type | type | `CheckpointPhaseHandlers` |
| [`CheckpointTaskDefinition`](../declarations/core/engine/checkpoint-task.md#symbol-checkpointtaskdefinition) | type | type | `CheckpointTaskDefinition` |
| [`CheckpointTaskWake`](../declarations/core/engine/checkpoint-task.md#symbol-checkpointtaskwake) | type | type | `CheckpointTaskWake` |
| [`CheckpointTransition`](../declarations/core/engine/checkpoint-task.md#symbol-checkpointtransition) | type | type | `CheckpointTransition` |
| [`CheckpointWarning`](../declarations/core/engine/checkpoint-warning.md#symbol-checkpointwarning) | type | type | `CheckpointWarning` |
| [`ChildRunHandle`](../declarations/core/engine/durable-engine.md#symbol-childrunhandle) | type | interface | `ChildRunHandle` |
| [`ChildRunOptions`](../declarations/core/engine/durable-engine.md#symbol-childrunoptions) | type | type | `ChildRunOptions` |
| [`ChildRunSelection`](../declarations/core/engine/durable-engine.md#symbol-childrunselection) | type | type | `ChildRunSelection` |
| [`CompiledCheckpointTask`](../declarations/core/engine/checkpoint-task.md#symbol-compiledcheckpointtask) | type | type | `CompiledCheckpointTask` |
| [`CreateScheduleOptions`](../declarations/core/engine/schedules.md#symbol-createscheduleoptions) | type | type | `CreateScheduleOptions` |
| [`DurableEngine`](../declarations/core/engine/durable-engine.md#symbol-durableengine) | type | interface | `DurableEngine` |
| [`EngineFactory`](../declarations/core/engine/engine-factory.md#symbol-enginefactory) | type | type | `EngineFactory` |
| [`EngineJsonPrimitive`](../declarations/core/engine/durable-engine.md#symbol-enginejsonprimitive) | type | type | `EngineJsonPrimitive` |
| [`EngineJsonValue`](../declarations/core/engine/durable-engine.md#symbol-enginejsonvalue) | type | type | `EngineJsonValue` |
| [`InProcessEngine`](../declarations/agent/engine/in-process-engine.md#symbol-inprocessengine) | runtime, type | class | `InProcessEngine` |
| [`InProcessEngineOptions`](../declarations/agent/engine/in-process-engine.md#symbol-inprocessengineoptions) | type | type | `InProcessEngineOptions` |
| [`ListSchedulesOptions`](../declarations/core/engine/schedules.md#symbol-listschedulesoptions) | type | type | `ListSchedulesOptions` |
| [`ParsedCronExpression`](../declarations/core/engine/schedules.md#symbol-parsedcronexpression) | type | type | `ParsedCronExpression` |
| [`ReplayTestEngine`](../declarations/agent/engine/replay-test-engine.md#symbol-replaytestengine) | runtime, type | class | `ReplayTestEngine` |
| [`ReplayTestEngineOptions`](../declarations/agent/engine/replay-test-engine.md#symbol-replaytestengineoptions) | type | type | `ReplayTestEngineOptions` |
| [`RunId`](../declarations/core/engine/durable-engine.md#symbol-runid) | type | type | `RunId` |
| [`RunOutcome`](../declarations/core/engine/durable-engine.md#symbol-runoutcome) | type | type | `RunOutcome` |
| [`RunRecord`](../declarations/core/engine/durable-engine.md#symbol-runrecord) | type | type | `RunRecord` |
| [`RunSession`](../declarations/core/engine/durable-engine.md#symbol-runsession) | type | interface | `RunSession` |
| [`RunStartTransition`](../declarations/core/engine/durable-engine.md#symbol-runstarttransition) | type | type | `RunStartTransition` |
| [`RunState`](../declarations/core/engine/durable-engine.md#symbol-runstate) | type | type | `RunState` |
| [`RunTerminalParticipant`](../declarations/core/engine/durable-engine.md#symbol-runterminalparticipant) | type | interface | `RunTerminalParticipant` |
| [`RunTerminalScope`](../declarations/core/engine/durable-engine.md#symbol-runterminalscope) | type | type | `RunTerminalScope` |
| [`RunTerminalTransition`](../declarations/core/engine/durable-engine.md#symbol-runterminaltransition) | type | type | `RunTerminalTransition` |
| [`ScheduleMisfirePolicy`](../declarations/core/engine/schedules.md#symbol-schedulemisfirepolicy) | type | type | `ScheduleMisfirePolicy` |
| [`ScheduleOverlapPolicy`](../declarations/core/engine/schedules.md#symbol-scheduleoverlappolicy) | type | type | `ScheduleOverlapPolicy` |
| [`ScheduleRecord`](../declarations/core/engine/schedules.md#symbol-schedulerecord) | type | type | `ScheduleRecord` |
| [`ScheduleSpec`](../declarations/core/engine/schedules.md#symbol-schedulespec) | type | type | `ScheduleSpec` |
| [`ScheduleTriggerResult`](../declarations/core/engine/schedules.md#symbol-scheduletriggerresult) | type | type | `ScheduleTriggerResult` |
| [`SendSignalOptions`](../declarations/core/engine/durable-engine.md#symbol-sendsignaloptions) | type | type | `SendSignalOptions` |
| [`SignalDefinition`](../declarations/agent/engine/signal-definitions.md#symbol-signaldefinition) | type | type | `SignalDefinition` |
| [`SignalSubscription`](../declarations/core/engine/durable-engine.md#symbol-signalsubscription) | type | type | `SignalSubscription` |
| [`SignalValidationError`](../declarations/core/engine/signal-validation.md#symbol-signalvalidationerror) | runtime, type | class | `SignalValidationError` |
| [`SignalValidator`](../declarations/core/engine/signal-validation.md#symbol-signalvalidator) | type | type | `SignalValidator` |
| [`SignalWake`](../declarations/core/engine/durable-engine.md#symbol-signalwake) | type | type | `SignalWake` |
| [`StartRunOptions`](../declarations/core/engine/durable-engine.md#symbol-startrunoptions) | type | type | `StartRunOptions` |
| [`StepCommitTransaction`](../declarations/core/engine/durable-engine.md#symbol-stepcommittransaction) | type | type | `StepCommitTransaction` |
| [`StepOptions`](../declarations/core/engine/durable-engine.md#symbol-stepoptions) | type | type | `StepOptions` |
| [`StepRetryPolicy`](../declarations/core/engine/durable-engine.md#symbol-stepretrypolicy) | type | type | `StepRetryPolicy` |
| [`UpdateScheduleOptions`](../declarations/core/engine/schedules.md#symbol-updatescheduleoptions) | type | type | `UpdateScheduleOptions` |
| [`WorkflowContext`](../declarations/core/engine/durable-engine.md#symbol-workflowcontext) | type | interface | `WorkflowContext` |
| [`WorkflowDefinition`](../declarations/core/engine/durable-engine.md#symbol-workflowdefinition) | type | type | `WorkflowDefinition` |
| [`WorkflowJournalSnapshotEntry`](../declarations/core/engine/durable-engine.md#symbol-workflowjournalsnapshotentry) | type | type | `WorkflowJournalSnapshotEntry` |
| [`WorkflowMigrationContext`](../declarations/core/engine/durable-engine.md#symbol-workflowmigrationcontext) | type | type | `WorkflowMigrationContext` |
| [`WorkflowMigrationResult`](../declarations/core/engine/durable-engine.md#symbol-workflowmigrationresult) | type | type | `WorkflowMigrationResult` |
| [`checkpointWarning`](../declarations/core/engine/checkpoint-warning.md#symbol-checkpointwarning-1) | runtime | function | `checkpointWarning` |
| [`defineCheckpointTask`](../declarations/core/engine/checkpoint-task.md#symbol-definecheckpointtask) | runtime | function | `defineCheckpointTask` |
| [`defineEngineFactory`](../declarations/core/engine/engine-factory.md#symbol-defineenginefactory) | runtime | function | `defineEngineFactory` |
| [`defineSignal`](../declarations/agent/engine/signal-definitions.md#symbol-definesignal) | runtime | function | `defineSignal` |
| [`defineWorkflow`](../declarations/agent/execution/workflow-definition.md#symbol-defineworkflow) | runtime | function | `defineWorkflow` |
| [`nextScheduleRun`](../declarations/core/engine/schedules.md#symbol-nextschedulerun) | runtime | function | `nextScheduleRun` |
| [`parseCronExpression`](../declarations/core/engine/schedules.md#symbol-parsecronexpression) | runtime | function | `parseCronExpression` |
| [`validateScheduleSpec`](../declarations/core/engine/schedules.md#symbol-validateschedulespec) | runtime | function | `validateScheduleSpec` |
| [`waitForAnyChild`](../declarations/agent/execution/child-runs.md#symbol-waitforanychild) | runtime | function | `waitForAnyChild` |
| [`withCleanup`](../declarations/agent/execution/cleanup.md#symbol-withcleanup) | runtime | function | `withCleanup` |
