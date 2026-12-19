# packages/environments/src/text-decoder.ts

[API index](../../README.md)

Source: [`packages/environments/src/text-decoder.ts`](../../../../packages/environments/src/text-decoder.ts).

## Symbol `StreamDecoder`

Kind: class.

[Source declaration](../../../../packages/environments/src/text-decoder.ts#L7).

```ts
export declare class StreamDecoder {
	decode(bytes?: Uint8Array): string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `decode` | [Source](../../../../packages/environments/src/text-decoder.ts#L10) |

## Symbol `rangeDecoder`

Kind: function.

[Source declaration](../../../../packages/environments/src/text-decoder.ts#L1).

```ts
export declare function rangeDecoder(): TextDecoder;
```

## Symbol `startsWithBom`

Kind: function.

[Source declaration](../../../../packages/environments/src/text-decoder.ts#L4).

```ts
export declare function startsWithBom(bytes: Uint8Array): boolean;
```
