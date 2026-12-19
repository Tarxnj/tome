# packages/ai/src/audio.ts

[API index](../../README.md)

Source: [`packages/ai/src/audio.ts`](../../../../packages/ai/src/audio.ts).

## Symbol `AudioTranscriber`

Kind: type.

[Source declaration](../../../../packages/ai/src/audio.ts#L2).

```ts
export type AudioTranscriber = (audio: Blob, options?: {
	signal?: AbortSignal;
	language?: string;
}) => Promise<string>;
```

## Symbol `createHttpTranscriber`

Kind: function.

[Source declaration](../../../../packages/ai/src/audio.ts#L5).

```ts
export declare function createHttpTranscriber(options: {
	url: string;
	model: string;
	apiKey?: string;
	fetch?: typeof fetch;
}): AudioTranscriber;
```

Referenced declarations: [`AudioTranscriber`](audio.md#symbol-audiotranscriber).
