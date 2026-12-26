# packages/agent/src/conversations/entries.ts

[API index](../../../README.md)

Source: [`packages/agent/src/conversations/entries.ts`](../../../../../packages/agent/src/conversations/entries.ts).

## Symbol `AssistantEntry`

Kind: value.

[Source declaration](../../../../../packages/agent/src/conversations/entries.ts#L20).

```ts
declare const AssistantEntry: Entry<{
	runId: string;
}>;
```

Referenced declarations: [`Entry`](conversation-records.md#symbol-entry).

## Symbol `CompactionEntry`

Kind: value.

[Source declaration](../../../../../packages/agent/src/conversations/entries.ts#L28).

```ts
declare const CompactionEntry: Entry<{
	reason: CompactionReason;
}>;
```

Referenced declarations: [`CompactionReason`](../agents/agent-options.md#symbol-compactionreason), [`Entry`](conversation-records.md#symbol-entry).

## Symbol `ResetEntry`

Kind: value.

[Source declaration](../../../../../packages/agent/src/conversations/entries.ts#L26).

```ts
declare const ResetEntry: Entry<never>;
```

Referenced declarations: [`Entry`](conversation-records.md#symbol-entry).

## Symbol `SystemEntry`

Kind: value.

[Source declaration](../../../../../packages/agent/src/conversations/entries.ts#L22).

```ts
declare const SystemEntry: Entry<never>;
```

Referenced declarations: [`Entry`](conversation-records.md#symbol-entry).

## Symbol `ToolResultEntry`

Kind: value.

[Source declaration](../../../../../packages/agent/src/conversations/entries.ts#L24).

```ts
declare const ToolResultEntry: Entry<{
	diagnostics: ToolDiagnostic[];
}>;
```

Referenced declarations: [`Entry`](conversation-records.md#symbol-entry), [`ToolDiagnostic`](../tools/tool-execution.md#symbol-tooldiagnostic).

## Symbol `UserEntry`

Kind: value.

[Source declaration](../../../../../packages/agent/src/conversations/entries.ts#L18).

```ts
declare const UserEntry: Entry<never>;
```

Referenced declarations: [`Entry`](conversation-records.md#symbol-entry).

## Symbol `defineEntry`

Kind: function.

[Source declaration](../../../../../packages/agent/src/conversations/entries.ts#L7).

```ts
export declare function defineEntry<Value extends JsonValue = never>(kind: string): Entry<Value>;
```

Referenced declarations: [`Entry`](conversation-records.md#symbol-entry), [`JsonValue`](../../spine/json.md#symbol-jsonvalue).
