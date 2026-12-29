export type PCMPlayerMessage =
    | { type: "write"; pcm: Float32Array<ArrayBuffer> }
    | { type: "drain" }
    | { type: "stop" };

export type PCMPlayerEvent =
    | { type: "consumed"; frames: number }
    | { type: "drained" }
    | { type: "error"; message: string };

export type PCMOutputFormat = { channels: number; sampleRate: number };

export type OggWorkerRequest =
    | { type: "init"; format: PCMOutputFormat }
    | { type: "decode"; chunk: Uint8Array<ArrayBuffer> }
    | { type: "flush" };

export type OggWorkerResponse =
    | { type: "result"; pcm: Float32Array<ArrayBuffer> | null }
    | { type: "error"; message: string };
