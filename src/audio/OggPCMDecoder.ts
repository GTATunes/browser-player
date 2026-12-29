import { OggVorbisDecoder } from "@wasm-audio-decoders/ogg-vorbis";
import { OggOpusDecoder } from "ogg-opus-decoder";
import type { PCMOutputFormat } from "./messages";

type DecodedAudio = {
    channelData: Float32Array[];
    samplesDecoded: number;
    sampleRate: number;
};

/** Runs entirely in our worker, including the codec parser and PCM conversion. */
export class OggPCMDecoder {
    private readonly format: PCMOutputFormat;
    private decoder?: OggVorbisDecoder | OggOpusDecoder;
    private header = new Uint8Array(0);
    private resampleOffset = 0;

    constructor(format: PCMOutputFormat) {
        this.format = format;
    }

    async decode(chunk: Uint8Array): Promise<Float32Array<ArrayBuffer> | null> {
        if (!this.decoder) {
            const header = new Uint8Array(this.header.length + chunk.length);
            header.set(this.header);
            header.set(chunk, this.header.length);
            this.header = header;

            const codec = this.detectCodec(header);
            if (!codec) return null;

            this.decoder = codec === "opus" ? new OggOpusDecoder() : new OggVorbisDecoder();
            await this.decoder.ready;
            chunk = header;
            this.header = new Uint8Array(0);
        }

        return this.toPCM(await this.decoder.decode(chunk));
    }

    async flush(): Promise<Float32Array<ArrayBuffer> | null> {
        if (!this.decoder) throw new Error("Incomplete OGG header.");
        try {
            return this.toPCM(await this.decoder.flush());
        } finally {
            this.decoder.free();
            this.decoder = undefined;
        }
    }

    private detectCodec(data: Uint8Array): "opus" | "vorbis" | undefined {
        if (data.length < 27) return;
        if (data[0] !== 0x4f || data[1] !== 0x67 || data[2] !== 0x67 || data[3] !== 0x53) {
            throw new Error("Invalid OGG stream.");
        }
        const offset = 27 + data[26]!;
        if (data.length < offset + 8) return;
        const signature = new TextDecoder().decode(data.subarray(offset, offset + 8));
        if (signature === "OpusHead") return "opus";
        if (data[offset] === 0x01 && signature.slice(1, 7) === "vorbis") return "vorbis";
        throw new Error("Unsupported OGG codec.");
    }

    private toPCM(decoded: DecodedAudio): Float32Array<ArrayBuffer> | null {
        if (!decoded.samplesDecoded) return null;
        const { channels, sampleRate } = this.format;
        const ratio = decoded.sampleRate / sampleRate;
        const frames = Math.max(0, Math.ceil((decoded.samplesDecoded - this.resampleOffset) / ratio));
        const pcm = new Float32Array(frames * channels);

        for (let frame = 0; frame < frames; frame++) {
            const position = this.resampleOffset + frame * ratio;
            const index = Math.floor(position);
            const fraction = position - index;
            for (let channel = 0; channel < channels; channel++) {
                const source = decoded.channelData[Math.min(channel, decoded.channelData.length - 1)]!;
                const a = source[Math.min(index, source.length - 1)]!;
                const b = source[Math.min(index + 1, source.length - 1)]!;
                pcm[frame * channels + channel] = a + (b - a) * fraction;
            }
        }

        this.resampleOffset += frames * ratio - decoded.samplesDecoded;
        return pcm.length ? pcm : null;
    }
}
