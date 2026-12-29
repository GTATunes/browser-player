import { OggPCMDecoder } from "./OggPCMDecoder";
import type { OggWorkerRequest, OggWorkerResponse } from "./messages";

// Keep worker types local so the application can retain its DOM tsconfig.
const scope = globalThis as unknown as {
    onmessage: (event: MessageEvent<OggWorkerRequest>) => void;
    postMessage(message: OggWorkerResponse, transfer: Transferable[]): void;
};
let decoder: OggPCMDecoder | undefined;

scope.onmessage = async ({ data }) => {
    try {
        let pcm: Float32Array<ArrayBuffer> | null = null;
        if (data.type === "init") {
            decoder = new OggPCMDecoder(data.format);
        } else {
            if (!decoder) throw new Error("OGG decoder is not initialized.");
            pcm = data.type === "decode"
                ? await decoder.decode(data.chunk)
                : await decoder.flush();
        }
        scope.postMessage({ type: "result", pcm }, pcm ? [pcm.buffer] : []);
    } catch (error) {
        scope.postMessage({
            type: "error",
            message: error instanceof Error ? error.message : String(error)
        }, []);
    }
};
