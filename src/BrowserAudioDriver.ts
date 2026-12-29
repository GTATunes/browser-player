import { PCM_FORMAT } from "@gtatunes/player-dk/consts/PCM_FORMAT";
import type AudioDriver from "@gtatunes/player-dk/sdk/interfaces/AudioDriver";
import type { PCMPlayerEvent, PCMPlayerMessage } from "./audio/messages";
import pcmPlayerWorkletUrl from './audio/pcm-player.worklet.ts?worker&url';

function createSessionAudioSource(): Blob {
    // A real, seekable media resource lets Chrome retain a paused player when
    // suspending Web Audio removes the context from its native media session.
    const sampleRate = 8000;
    const dataBytes = sampleRate * 10 * 2;
    const wav = new ArrayBuffer(44 + dataBytes);
    const header = new DataView(wav);
    const tag = (offset: number, value: string) => {
        for (let index = 0; index < value.length; index++) {
            header.setUint8(offset + index, value.charCodeAt(index));
        }
    };
    tag(0, "RIFF");
    header.setUint32(4, 36 + dataBytes, true);
    tag(8, "WAVE");
    tag(12, "fmt ");
    header.setUint32(16, 16, true);
    header.setUint16(20, 1, true); // Linear PCM.
    header.setUint16(22, 1, true); // Mono.
    header.setUint32(24, sampleRate, true);
    header.setUint32(28, sampleRate * 2, true);
    header.setUint16(32, 2, true);
    header.setUint16(34, 16, true);
    tag(36, "data");
    header.setUint32(40, dataBytes, true);
    return new Blob([wav], { type: "audio/wav" });
}

export { pcmPlayerWorkletUrl };

export type BrowserAudioDriverOptions = {
    workerScriptProxy: {
        oggDecoder: string,
        pcmPlayer: string
    }
}

export class BrowserAudioDriver implements AudioDriver {
    private _context: AudioContext;
    public readonly audio: HTMLAudioElement;

    private readonly sessionAudioURL: string;
    private readonly stream: WritableStream<Float32Array<ArrayBufferLike>>;
    private readonly ready: Promise<void>;
    private readonly maxBufferedDuration = 100; // milliseconds
    private readonly capacityFrames: number;
    private node?: AudioWorkletNode;
    private readonly sources = new Set<AudioBufferSourceNode>();
    private nextStartTime = 0;
    private initialized = false;
    private queuedFrames = 0;
    private isDestroyed = false;
    private failure?: Error;
    private wake?: () => void;
    private streamController?: WritableStreamDefaultController;
    private drainComplete?: () => void;
    private closing?: Promise<void>;
    private readonly pcmPlayerWorkletProxy: string

    public get context(): AudioContext {
        return this._context;
    }

    constructor(
        audio: HTMLAudioElement = document.createElement("audio"),
        pcmPlayerWorkletProxy?: string
    ) {
        this.pcmPlayerWorkletProxy = pcmPlayerWorkletProxy ?? pcmPlayerWorkletUrl;
        console.log(this.pcmPlayerWorkletProxy);
        this.audio = audio;
        this.sessionAudioURL = URL.createObjectURL(createSessionAudioSource());
        this.audio.src = this.sessionAudioURL;
        this.audio.loop = true;
        this.audio.preload = "auto";
        this._context = new AudioContext({
            sampleRate: PCM_FORMAT.sampleRate,
            latencyHint: "interactive"
        });
        // Where supported, include Web Audio in the browser's playback session.
        const audioSession = (navigator as Navigator & {
            audioSession?: { type: string };
        }).audioSession;
        if (audioSession) audioSession.type = "playback";
        this.capacityFrames = Math.ceil(
            PCM_FORMAT.sampleRate * this.maxBufferedDuration / 1000
        );

        this.stream = new WritableStream({
            start: (controller) => {
                this.streamController = controller;
                // WritableStream.abort() must interrupt a blocked write as well.
                controller.signal?.addEventListener("abort", () => {
                    void this.destroy();
                }, { once: true });
            },
            write: (chunk) => this.write(chunk).catch((error: unknown) => {
                const failure = error instanceof Error ? error : new Error(String(error));
                this.fail(failure);
                throw failure;
            }),
            close: async () => {
                try {
                    await this.drain();
                } finally {
                    await this.destroy();
                }
            },
            abort: () => this.destroy()
        });

        // Keep playback available when a browser cannot initialize a worklet.
        this.ready = this.initialize().catch((error: unknown) => {
            if (this.destroyed) return;
            this.node?.disconnect();
            this.node?.port.close();
            this.node = undefined;
            console.warn("AudioWorklet initialization failed; using AudioBuffer playback.", error);
        });

        // Construction must not start consuming PCM before an explicit play().
        void this.context.suspend().catch((error: unknown) => {
            if (!this.destroyed) this.fail(new Error("Cannot suspend audio context.", { cause: error }));
        });
        this.context.onstatechange = () => {
            if (this.context.state === "closed" && !this.destroyed) {
                this.fail(new Error("Audio context was closed externally."));
            }
        };
    }

    get input(): WritableStream<Float32Array<ArrayBufferLike>> {
        return this.stream;
    }

    get destroyed(): boolean {
        return this.isDestroyed;
    }

    get playbackMode(): "worklet" | "buffer" | "initializing" {
        return this.node ? "worklet" : this.initialized ? "buffer" : "initializing";
    }

    get paused(): boolean {
        return this.context.state !== "running";
    }

    async play(): Promise<void> {
        this.assertActive();
        if (!this.audio.getAttribute("src")) this.audio.src = this.sessionAudioURL;
        // Resume before awaiting initialization to preserve user activation.
        await Promise.all([this.audio.play(), this.context.resume(), this.ready]);
        this.assertActive();
    }

    async pause(): Promise<void> {
        this.assertActive();
        // Pause the regular player first. Keep its source attached so Chrome can
        // retain native controls after the context releases its audio focus.
        this.audio.pause();
        // Suspending freezes queued PCM and its backpressure until play().
        await this.context.suspend();
        this.assertActive();
    }

    async stop(): Promise<void> {
        const paused = this.pause();
        // Stop releases the retained player; a later play() restores its source.
        this.audio.removeAttribute("src");
        this.audio.load();
        await paused;
    }

    private async initialize(): Promise<void> {
        try {
            await this.initializeWorklet();
        } finally {
            this.initialized = true;
        }
    }

    private async initializeWorklet(): Promise<void> {
        if (!this.context.audioWorklet || typeof AudioWorkletNode === "undefined") {
            const reason = globalThis.isSecureContext === false
                ? "AudioWorklet requires HTTPS; this page is not a secure context."
                : "AudioWorklet is unavailable in this browser.";
            console.warn(`${reason} Using AudioBuffer playback.`);
            return;
        }

        await this.context.audioWorklet.addModule(this.pcmPlayerWorkletProxy);
        if (this.destroyed) return;

        this.node = new AudioWorkletNode(this.context, "gtatunes-pcm-player", {
            numberOfInputs: 0,
            numberOfOutputs: 1,
            outputChannelCount: [PCM_FORMAT.channels],
            processorOptions: {
                channels: PCM_FORMAT.channels,
                capacityFrames: this.capacityFrames,
                startupFrames: Math.ceil(PCM_FORMAT.sampleRate * 0.05),
                notifyFrames: Math.ceil(PCM_FORMAT.sampleRate * 0.02)
            }
        });
        this.node.port.onmessage = ({ data }: MessageEvent<PCMPlayerEvent>) => {
            if (data.type === "consumed") {
                this.queuedFrames -= data.frames;
                this.wake?.();
            } else if (data.type === "drained") {
                this.drainComplete?.();
            } else {
                this.fail(new Error(data.message));
            }
        };
        this.node.onprocessorerror = () => {
            this.fail(new Error("AudioWorklet processor failed."));
        };
        this.node.connect(this.context.destination);
    }

    private async write(chunk: Float32Array<ArrayBufferLike>): Promise<void> {
        this.assertActive();
        if (chunk.length % PCM_FORMAT.channels !== 0) {
            throw new Error("Invalid PCM chunk length.");
        }
        if (chunk.length === 0) return;

        await this.ready;
        this.assertActive();

        let offset = 0;
        while (offset < chunk.length) {
            this.assertActive();
            if (this.queuedFrames >= this.capacityFrames) {
                // Woken by actual audio consumption, never a wall-clock timer.
                await new Promise<void>((resolve) => { this.wake = resolve; });
                this.wake = undefined;
                continue;
            }

            const frames = Math.min(
                this.capacityFrames - this.queuedFrames,
                (chunk.length - offset) / PCM_FORMAT.channels
            );
            const end = offset + frames * PCM_FORMAT.channels;
            // Own the transferred buffer; callers may retain or reuse their PCM.
            const pcm = new Float32Array(chunk.subarray(offset, end));
            this.queuedFrames += frames;
            if (this.node) this.send({ type: "write", pcm }, [pcm.buffer]);
            else this.scheduleBuffer(pcm);
            offset = end;
        }
    }

    private scheduleBuffer(pcm: Float32Array): void {
        const { channels, sampleRate } = PCM_FORMAT;
        const totalFrames = pcm.length / channels;
        // Small sources release capacity before the entire queue runs dry.
        const blockFrames = Math.ceil(sampleRate * 0.02);
        for (let offset = 0; offset < totalFrames; offset += blockFrames) {
            const frames = Math.min(blockFrames, totalFrames - offset);
            const buffer = this.context.createBuffer(channels, frames, sampleRate);
            for (let channel = 0; channel < channels; channel++) {
                const output = buffer.getChannelData(channel);
                for (let frame = 0; frame < frames; frame++) {
                    output[frame] = pcm[(offset + frame) * channels + channel]!;
                }
            }
            const source = this.context.createBufferSource();
            source.buffer = buffer;
            source.connect(this.context.destination);
            source.onended = () => {
                source.disconnect();
                this.sources.delete(source);
                this.queuedFrames -= frames;
                this.wake?.();
                if (this.sources.size === 0) this.drainComplete?.();
            };
            if (this.nextStartTime <= this.context.currentTime) {
                this.nextStartTime = this.context.currentTime + 0.05;
            }
            this.sources.add(source);
            source.start(this.nextStartTime);
            this.nextStartTime += buffer.duration;
        }
    }

    private async drain(): Promise<void> {
        await this.ready;
        this.assertActive();
        if (!this.node && this.sources.size === 0) return;
        await new Promise<void>((resolve) => {
            this.drainComplete = resolve;
            if (this.node) this.send({ type: "drain" });
        });
        this.drainComplete = undefined;
        this.assertActive();
    }

    private send(message: PCMPlayerMessage, transfer: Transferable[] = []): void {
        this.node!.port.postMessage(message, transfer);
    }

    private assertActive(): void {
        if (this.failure) throw this.failure;
        if (this.destroyed) throw new Error("Audio driver is destroyed.");
    }

    private fail(error: Error): void {
        if (this.destroyed) return;
        console.error("BrowserAudioDriver failed:", error);
        this.failure = error;
        this.streamController?.error(error);
        void this.destroy();
    }

    destroy(): Promise<void> {
        if (this.closing) return this.closing;
        this.isDestroyed = true;
        this.wake?.();
        this.drainComplete?.();
        this.node?.port.postMessage({ type: "stop" } satisfies PCMPlayerMessage);
        this.node?.port.close();
        this.node?.disconnect();
        for (const source of this.sources) {
            source.onended = null;
            source.stop();
            source.disconnect();
        }
        this.sources.clear();
        this.audio.pause();
        this.audio.removeAttribute("src");
        this.audio.load();
        URL.revokeObjectURL(this.sessionAudioURL);
        this.context.onstatechange = null;
        this.closing = this.context.state === "closed" ? Promise.resolve() : this.context.close();
        return this.closing;
    }
}
