declare abstract class AudioWorkletProcessor {
	readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: new () => AudioWorkletProcessor): void;

class VoiceCaptureProcessor extends AudioWorkletProcessor {
	private buffer = new Float32Array(2048);
	private used = 0;
	process(inputs: Float32Array[][]): boolean {
		const samples = inputs[0]?.[0];
		if (samples)
			for (const sample of samples) {
				this.buffer[this.used++] = sample;
				if (this.used === this.buffer.length) {
					this.port.postMessage(this.buffer, [this.buffer.buffer]);
					this.buffer = new Float32Array(2048);
					this.used = 0;
				}
			}
		return true;
	}
}
registerProcessor("tome-voice-capture", VoiceCaptureProcessor);
export {};
