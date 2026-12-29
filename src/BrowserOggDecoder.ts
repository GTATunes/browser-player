import { PCM_FORMAT } from "@gtatunes/player-dk/consts/PCM_FORMAT";
import type OggDecoder from "@gtatunes/player-dk/sdk/interfaces/OggDecoder";
import type { OggWorkerRequest, OggWorkerResponse } from "./audio/messages";
import oggDecoderWorkerUrl from './audio/ogg-decoder.worker?worker&url';

export class BrowserOggDecoder implements OggDecoder {
    private readonly oggDecoderWorkerProxy: string;

    constructor(
        oggDecoderWorkerProxy?: string
    ) {
        this.oggDecoderWorkerProxy = oggDecoderWorkerProxy ?? oggDecoderWorkerUrl;
        console.log(oggDecoderWorkerProxy);
    }

    decodeOgg(ogg: ReadableStream<Uint8Array>, signal?: AbortSignal): ReadableStream<Float32Array> {
        const reader = ogg.getReader();
        let worker: Worker | undefined;
        let stopped = false;
        let output: ReadableStreamDefaultController<Float32Array>;
        let pending: {
            resolve(pcm: Float32Array<ArrayBuffer> | null): void;
            reject(reason: unknown): void;
        } | undefined;

        const shutdown = (reason?: unknown, cancelSource = false) => {
            if (stopped) return;
            stopped = true;
            signal?.removeEventListener("abort", onAbort);
            worker?.terminate();
            pending?.reject(reason ?? new Error("OGG decoder stopped."));
            pending = undefined;
            if (cancelSource) {
                void reader.cancel(reason).catch(() => {}).finally(() => reader.releaseLock());
            } else {
                reader.releaseLock();
            }
        };

        const fail = (reason: unknown) => {
            if (stopped) return;
            output.error(reason);
            shutdown(reason, true);
        };
        const onAbort = () => fail(signal!.reason);

        const request = (message: OggWorkerRequest): Promise<Float32Array<ArrayBuffer> | null> => {
            return new Promise((resolve, reject) => {
                pending = { resolve, reject };
                try {
                    worker!.postMessage(message, message.type === "decode" ? [message.chunk.buffer] : []);
                } catch (error) {
                    pending = undefined;
                    reject(error);
                }
            });
        };

        return new ReadableStream<Float32Array>({
            start: (controller) => {
                output = controller;
                if (signal?.aborted) {
                    onAbort();
                    return;
                }
                signal?.addEventListener("abort", onAbort, { once: true });
                try {
                    worker = new Worker(
                        this.oggDecoderWorkerProxy,
                        {
                            type: "module"
                        }
                    );
                    worker.onmessage = ({ data }: MessageEvent<OggWorkerResponse>) => {
                        const operation = pending;
                        pending = undefined;
                        if (data.type === "error") operation?.reject(new Error(data.message));
                        else operation?.resolve(data.pcm);
                    };
                    worker.onerror = (event) => {
                        event.preventDefault();
                        fail(new Error(event.message || "OGG decoder worker failed."));
                    };
                    worker.onmessageerror = () => fail(new Error("Invalid OGG decoder worker response."));
                    return request({ type: "init", format: PCM_FORMAT }).then(() => {}).catch(fail);
                } catch (error) {
                    fail(error);
                }
            },
            pull: async (controller) => {
                try {
                    while (!stopped) {
                        const { value, done } = await reader.read();
                        if (stopped) return;
                        // Copy input so transferring never detaches a caller-owned buffer.
                        const pcm = await request(done
                            ? { type: "flush" }
                            : { type: "decode", chunk: new Uint8Array(value) });
                        if (stopped) return;
                        if (pcm?.length) controller.enqueue(pcm);
                        if (done) {
                            controller.close();
                            shutdown();
                            return;
                        }
                        if (pcm?.length) return;
                    }
                } catch (error) {
                    fail(error);
                }
            },
            cancel: (reason) => shutdown(reason, true)
        }, { highWaterMark: 0 });
    }
}
