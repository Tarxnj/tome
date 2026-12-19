# packages/ai/src/api/shared/system-one-protocol.ts

[API index](../../../../README.md)

Source: [`packages/ai/src/api/shared/system-one-protocol.ts`](../../../../../../packages/ai/src/api/shared/system-one-protocol.ts).

## Symbol `ResolvedSystemOneCompat`

Kind: type.

[Source declaration](../../../../../../packages/ai/src/api/shared/system-one-protocol.ts#L20).

```ts
export type ResolvedSystemOneCompat = Required<SystemOneCompat>;
```

Referenced declarations: [`SystemOneCompat`](../../providers/compat-schema.md#symbol-systemonecompat).

## Symbol `SystemOneImageInput`

Kind: type.

[Source declaration](../../../../../../packages/ai/src/api/shared/system-one-protocol.ts#L19).

```ts
export type SystemOneImageInput = NonNullable<SystemOneCompat["imageInput"]>;
```

Referenced declarations: [`SystemOneCompat`](../../providers/compat-schema.md#symbol-systemonecompat).

## Symbol `SystemOneTransport`

Kind: interface.

[Source declaration](../../../../../../packages/ai/src/api/shared/system-one-protocol.ts#L21).

```ts
export interface SystemOneTransport {
	api: ClassifierApi;
	label: string;
	detectCompat(model: ClassifierModel<ClassifierApi>): ResolvedSystemOneCompat;
	url(model: ClassifierModel<ClassifierApi>): URL;
	payload(model: ClassifierModel<ClassifierApi>, request: SystemOneWireRequest): unknown;
	output(body: unknown): Record<string, unknown>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `api` | [Source](../../../../../../packages/ai/src/api/shared/system-one-protocol.ts#L22) |
| `label` | [Source](../../../../../../packages/ai/src/api/shared/system-one-protocol.ts#L23) |
| `detectCompat` | [Source](../../../../../../packages/ai/src/api/shared/system-one-protocol.ts#L24) |
| `url` | [Source](../../../../../../packages/ai/src/api/shared/system-one-protocol.ts#L25) |
| `payload` | [Source](../../../../../../packages/ai/src/api/shared/system-one-protocol.ts#L26) |
| `output` | [Source](../../../../../../packages/ai/src/api/shared/system-one-protocol.ts#L27) |

Referenced declarations: [`ClassifierApi`](../../model-types.md#symbol-classifierapi), [`ClassifierModel`](../../model-types.md#symbol-classifiermodel), [`ResolvedSystemOneCompat`](system-one-protocol.md#symbol-resolvedsystemonecompat), [`SystemOneWireRequest`](system-one-protocol.md#symbol-systemonewirerequest).

## Symbol `SystemOneWireRequest`

Kind: interface.

[Source declaration](../../../../../../packages/ai/src/api/shared/system-one-protocol.ts#L13).

```ts
export interface SystemOneWireRequest {
	state: unknown;
	questions: Record<string, unknown>;
	assets?: Record<string, {
		type: "image";
		format: "png" | "jpeg";
		data_base64: string;
	}>;
	images?: string[];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `state` | [Source](../../../../../../packages/ai/src/api/shared/system-one-protocol.ts#L14) |
| `questions` | [Source](../../../../../../packages/ai/src/api/shared/system-one-protocol.ts#L15) |
| `assets` | [Source](../../../../../../packages/ai/src/api/shared/system-one-protocol.ts#L16) |
| `images` | [Source](../../../../../../packages/ai/src/api/shared/system-one-protocol.ts#L17) |

## Symbol `classifySystemOne`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/shared/system-one-protocol.ts#L126).

```ts
export declare function classifySystemOne(transport: SystemOneTransport, model: ClassifierModel<ClassifierApi>, context: ClassifierContext, options: ClassifierOptions | undefined): Promise<ClassifierResult>;
```

Referenced declarations: [`ClassifierApi`](../../model-types.md#symbol-classifierapi), [`ClassifierContext`](../../message-types.md#symbol-classifiercontext), [`ClassifierModel`](../../model-types.md#symbol-classifiermodel), [`ClassifierOptions`](../../provider-options.md#symbol-classifieroptions), [`ClassifierResult`](../../message-types.md#symbol-classifierresult), [`SystemOneTransport`](system-one-protocol.md#symbol-systemonetransport).
