# packages/codemode/src/source.ts

[API index](../../README.md)

Source: [`packages/codemode/src/source.ts`](../../../../packages/codemode/src/source.ts).

## Symbol `CODEMODE_OPTIONS_PREFIX`

Kind: value.

[Source declaration](../../../../packages/codemode/src/source.ts#L4).

```ts
declare const CODEMODE_OPTIONS_PREFIX = "// @options:";
```

## Symbol `CODEMODE_SOURCE_GRAMMAR`

Kind: value.

[Source declaration](../../../../packages/codemode/src/source.ts#L5).

```ts
declare const CODEMODE_SOURCE_GRAMMAR: string;
```

## Symbol `CodemodeSourceError`

Kind: class.

[Source declaration](../../../../packages/codemode/src/source.ts#L22).

```ts
export declare class CodemodeSourceError extends Error {
	constructor(message: string);
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../packages/codemode/src/source.ts#L23) |

## Symbol `CodemodeSourceOptions`

Kind: interface.

[Source declaration](../../../../packages/codemode/src/source.ts#L14).

```ts
export interface CodemodeSourceOptions {
	maxOutputTokens?: number;
	timeoutMs?: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `maxOutputTokens` | [Source](../../../../packages/codemode/src/source.ts#L15) |
| `timeoutMs` | [Source](../../../../packages/codemode/src/source.ts#L16) |

## Symbol `ParsedCodemodeSource`

Kind: interface.

[Source declaration](../../../../packages/codemode/src/source.ts#L18).

```ts
export interface ParsedCodemodeSource {
	code: string;
	options: CodemodeSourceOptions;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `code` | [Source](../../../../packages/codemode/src/source.ts#L19) |
| `options` | [Source](../../../../packages/codemode/src/source.ts#L20) |

Referenced declarations: [`CodemodeSourceOptions`](source.md#symbol-codemodesourceoptions).

## Symbol `parseCodemodeSource`

Kind: function.

[Source declaration](../../../../packages/codemode/src/source.ts#L298).

```ts
export declare function parseCodemodeSource(input: string): ParsedCodemodeSource;
```

Referenced declarations: [`ParsedCodemodeSource`](source.md#symbol-parsedcodemodesource).
