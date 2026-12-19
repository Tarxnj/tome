# packages/ai/src/utils/diagnostics.ts

[API index](../../../README.md)

Source: [`packages/ai/src/utils/diagnostics.ts`](../../../../../packages/ai/src/utils/diagnostics.ts).

## Symbol `AssistantMessageDiagnostic`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/utils/diagnostics.ts#L8).

```ts
export interface AssistantMessageDiagnostic {
	type: string;
	timestamp: number;
	error?: DiagnosticErrorInfo;
	details?: JsonObject;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `type` | [Source](../../../../../packages/ai/src/utils/diagnostics.ts#L9) |
| `timestamp` | [Source](../../../../../packages/ai/src/utils/diagnostics.ts#L10) |
| `error` | [Source](../../../../../packages/ai/src/utils/diagnostics.ts#L11) |
| `details` | [Source](../../../../../packages/ai/src/utils/diagnostics.ts#L12) |

Referenced declarations: [`DiagnosticErrorInfo`](diagnostics.md#symbol-diagnosticerrorinfo), [`JsonObject`](../json-types.md#symbol-jsonobject).

## Symbol `DiagnosticErrorInfo`

Kind: interface.

[Source declaration](../../../../../packages/ai/src/utils/diagnostics.ts#L2).

```ts
export interface DiagnosticErrorInfo {
	name?: string | undefined;
	message: string;
	stack?: string;
	code?: string | number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `name` | [Source](../../../../../packages/ai/src/utils/diagnostics.ts#L3) |
| `message` | [Source](../../../../../packages/ai/src/utils/diagnostics.ts#L4) |
| `stack` | [Source](../../../../../packages/ai/src/utils/diagnostics.ts#L5) |
| `code` | [Source](../../../../../packages/ai/src/utils/diagnostics.ts#L6) |

## Symbol `appendAssistantMessageDiagnostic`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/diagnostics.ts#L73).

```ts
export declare function appendAssistantMessageDiagnostic<T extends {
	diagnostics?: AssistantMessageDiagnostic[];
}>(message: T, diagnostic: AssistantMessageDiagnostic): void;
```

Referenced declarations: [`AssistantMessageDiagnostic`](diagnostics.md#symbol-assistantmessagediagnostic).

## Symbol `createAssistantMessageDiagnostic`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/diagnostics.ts#L61).

```ts
export declare function createAssistantMessageDiagnostic(type: string, error: unknown, details?: JsonObject): AssistantMessageDiagnostic;
```

Referenced declarations: [`AssistantMessageDiagnostic`](diagnostics.md#symbol-assistantmessagediagnostic), [`JsonObject`](../json-types.md#symbol-jsonobject).

## Symbol `extractDiagnosticError`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/diagnostics.ts#L48).

```ts
export declare function extractDiagnosticError(error: unknown): DiagnosticErrorInfo;
```

Referenced declarations: [`DiagnosticErrorInfo`](diagnostics.md#symbol-diagnosticerrorinfo).

## Symbol `formatThrownValue`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/diagnostics.ts#L36).

```ts
export declare function formatThrownValue(value: unknown): string;
```
