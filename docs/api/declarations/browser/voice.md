# packages/browser/src/voice.ts

[API index](../../README.md)

Source: [`packages/browser/src/voice.ts`](../../../../packages/browser/src/voice.ts).

## Symbol `VoiceCall`

Kind: interface.

[Source declaration](../../../../packages/browser/src/voice.ts#L239).

```ts
export interface VoiceCall {
	setMuted(muted: boolean): void;
	/** Transcribe speech collected so far when using an audio transcriber. */
	finishUtterance(): void;
	/** Read a reply with the browser voice while pausing microphone input. */
	speak(text: string): void;
	interrupt(): void;
	close(): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `setMuted` | [Source](../../../../packages/browser/src/voice.ts#L240) |
| `finishUtterance` | [Source](../../../../packages/browser/src/voice.ts#L242) |
| `speak` | [Source](../../../../packages/browser/src/voice.ts#L244) |
| `interrupt` | [Source](../../../../packages/browser/src/voice.ts#L245) |
| `close` | [Source](../../../../packages/browser/src/voice.ts#L246) |

## Symbol `hasBrowserRecognition`

Kind: function.

[Source declaration](../../../../packages/browser/src/voice.ts#L26).

```ts
export declare function hasBrowserRecognition(): boolean;
```

## Symbol `openVoiceCall`

Kind: function.

[Source declaration](../../../../packages/browser/src/voice.ts#L250).

```ts
export declare function openVoiceCall(options: {
	transcribe?: AudioTranscriber;
	signal?: AbortSignal;
	onText(text: string): void | Promise<void>;
	onError(message: string): void;
	onSpeakingChange?(speaking: boolean): void;
	/** Resolve after audio finishes. Stop playback when the signal aborts. */
	playReply?(text: string, signal: AbortSignal): Promise<void>;
	/** Playback failures are nonfatal. The microphone resumes unless muted. */
	onPlaybackError?(): void;
}): Promise<VoiceCall>;
```

Referenced declarations: [`AudioTranscriber`](../ai/audio.md#symbol-audiotranscriber), [`VoiceCall`](voice.md#symbol-voicecall).
