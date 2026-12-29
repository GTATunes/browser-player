import type { PCMPlayerEvent, PCMPlayerMessage } from "./messages";

// TypeScript's DOM library describes the node, but not the processor global.
declare class AudioWorkletProcessor {
    readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: typeof PCMPlayerProcessor): void;

type PlayerOptions = {
    channels: number;
    capacityFrames: number;
    startupFrames: number;
    notifyFrames: number;
};

class PCMPlayerProcessor extends AudioWorkletProcessor {
    private readonly channels: number;
    private readonly capacityFrames: number;
    private readonly startupFrames: number;
    private readonly notifyFrames: number;
    private readonly buffer: Float32Array;
    private readFrame = 0;
    private writeFrame = 0;
    private queuedFrames = 0;
    private consumedFrames = 0;
    private started = false;
    private draining = false;
    private stopped = false;

    constructor(options: AudioWorkletNodeOptions) {
        super();
        const config = options.processorOptions as PlayerOptions;
        this.channels = config.channels;
        this.capacityFrames = config.capacityFrames;
        this.startupFrames = Math.min(config.startupFrames, config.capacityFrames);
        this.notifyFrames = config.notifyFrames;
        this.buffer = new Float32Array(this.capacityFrames * this.channels);
        this.port.onmessage = ({ data }: MessageEvent<PCMPlayerMessage>) => {
            if (data.type === "stop") {
                this.stopped = true;
            } else if (data.type === "drain") {
                this.draining = true;
            } else {
                const frames = data.pcm.length / this.channels;
                if (!Number.isInteger(frames) || frames > this.capacityFrames - this.queuedFrames) {
                    this.port.postMessage({
                        type: "error", message: "Invalid PCM write or playback queue overflow."
                    } satisfies PCMPlayerEvent);
                    this.stopped = true;
                    return;
                }
                const offset = this.writeFrame * this.channels;
                const first = Math.min(data.pcm.length, this.buffer.length - offset);
                this.buffer.set(data.pcm.subarray(0, first), offset);
                this.buffer.set(data.pcm.subarray(first), 0);
                this.writeFrame = (this.writeFrame + frames) % this.capacityFrames;
                this.queuedFrames += frames;
            }
        };
    }

    process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
        const output = outputs[0];
        if (!output?.[0]) return !this.stopped;
        // Explicit silence ensures underruns never replay old samples.
        for (const channel of output) channel.fill(0);
        if (this.stopped) return false;

        if (!this.started && (this.draining || this.queuedFrames >= this.startupFrames)) {
            this.started = true;
        }

        if (this.started) {
            // Use the provided block length rather than assuming 128 frames.
            const frames = Math.min(output[0].length, this.queuedFrames);
            for (let frame = 0; frame < frames; frame++) {
                const offset = this.readFrame * this.channels;
                for (let channel = 0; channel < output.length; channel++) {
                    output[channel]![frame] = this.buffer[offset + channel] ?? 0;
                }
                this.readFrame = (this.readFrame + 1) % this.capacityFrames;
            }
            this.queuedFrames -= frames;
            this.consumedFrames += frames;
            if (this.queuedFrames === 0) this.started = false;
        }

        if (this.consumedFrames >= this.notifyFrames || (this.queuedFrames === 0 && this.consumedFrames > 0)) {
            this.port.postMessage({ type: "consumed", frames: this.consumedFrames } satisfies PCMPlayerEvent);
            this.consumedFrames = 0;
        }
        if (this.draining && this.queuedFrames === 0) {
            this.draining = false;
            this.port.postMessage({ type: "drained" } satisfies PCMPlayerEvent);
        }
        // Remain alive through an underrun so later writes can resume playback.
        return true;
    }
}

registerProcessor("gtatunes-pcm-player", PCMPlayerProcessor);
