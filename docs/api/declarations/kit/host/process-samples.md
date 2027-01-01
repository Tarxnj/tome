# packages/kit/src/host/process-samples.ts

[API index](../../../README.md)

Source: [`packages/kit/src/host/process-samples.ts`](../../../../../packages/kit/src/host/process-samples.ts).

## Symbol `connectProcessSamples`

Kind: function.

[Source declaration](../../../../../packages/kit/src/host/process-samples.ts#L60).

```ts
export declare function connectProcessSamples(channel: ObjectChannel): {
	inspect(signal: AbortSignal): Promise<{
		pid: number;
		rss: number;
		heap: number;
		cpuMs: number;
		uptimeMs: number;
		heapTotal?: number;
		external?: number;
		node?: string;
		platform?: string;
		arch?: string;
	}>;
	close: () => void;
};
```

Referenced declarations: [`ObjectChannel`](../objects/channel.md#symbol-objectchannel).

## Symbol `sampleProcess`

Kind: function.

[Source declaration](../../../../../packages/kit/src/host/process-samples.ts#L17).

```ts
export declare function sampleProcess(): ProcessSample;
```

Referenced declarations: [`ProcessSample`](../transport/protocol.md#symbol-processsample).

## Symbol `serveProcessSamples`

Kind: function.

[Source declaration](../../../../../packages/kit/src/host/process-samples.ts#L44).

```ts
export declare function serveProcessSamples(channel: ObjectChannel): () => void;
```

Referenced declarations: [`ObjectChannel`](../objects/channel.md#symbol-objectchannel).
