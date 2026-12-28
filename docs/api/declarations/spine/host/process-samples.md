# packages/spine/src/host/process-samples.ts

[API index](../../../README.md)

Source: [`packages/spine/src/host/process-samples.ts`](../../../../../packages/spine/src/host/process-samples.ts).

## Symbol `connectProcessSamples`

Kind: function.

[Source declaration](../../../../../packages/spine/src/host/process-samples.ts#L46).

```ts
export declare function connectProcessSamples(channel: ObjectChannel): {
	inspect(signal: AbortSignal): Promise<{
		pid: number;
		rss: number;
		heap: number;
		cpuMs: number;
		uptimeMs: number;
	}>;
	close: () => void;
};
```

Referenced declarations: [`ObjectChannel`](../objects/channel.md#symbol-objectchannel).

## Symbol `sampleProcess`

Kind: function.

[Source declaration](../../../../../packages/spine/src/host/process-samples.ts#L16).

```ts
export declare function sampleProcess(): ProcessSample;
```

Referenced declarations: [`ProcessSample`](../transport/protocol.md#symbol-processsample).

## Symbol `serveProcessSamples`

Kind: function.

[Source declaration](../../../../../packages/spine/src/host/process-samples.ts#L30).

```ts
export declare function serveProcessSamples(channel: ObjectChannel): () => void;
```

Referenced declarations: [`ObjectChannel`](../objects/channel.md#symbol-objectchannel).
