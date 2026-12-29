import GTATunesPlaybackEngine from "@gtatunes/player-dk/sdk/GTATunesPlaybackEngine";
import type { BrowserAudioDriver } from "./BrowserAudioDriver";
import type { BrowserOggDecoder } from "./BrowserOggDecoder";
import GTATunesAudioController from "@gtatunes/player-dk/sdk/GTATunesAudioController";

export class BrowserPlaybackEngine extends GTATunesPlaybackEngine<BrowserAudioDriver> {
    constructor(
        decoder: BrowserOggDecoder,
        audio: BrowserAudioDriver,
        controller: GTATunesAudioController = new GTATunesAudioController()
    ) {
        super(decoder, audio, controller);

        this.on('state.change', async (state) => {
            if (state === 'paused') {
                await this.audio.context.suspend();
                this.audio.audio.pause();
            } else if (state === 'playing' || state === 'static') {
                const { context, audioEl } = this;

                if (context.state === 'interrupted' || context.state === 'suspended') {
                    await context.resume();
                }

                if (audioEl.paused) {
                    await audioEl.play()
                }
            }
        });
    }

    public get audioEl(): HTMLAudioElement {
        return this.audio.audio;
    }

    public get context(): AudioContext {
        return this.audio.context;
    }

    private playGeneration = 0;

    override pause(): void {
        // A URL still loading must not override a later pause command.
        this.playGeneration++;
        super.pause();
    }

    override async playURL(url: string): Promise<void> {
        const generation = ++this.playGeneration;
        await super.playURL(url);
        if (generation === this.playGeneration && !this.audio.destroyed) {
            this.resume();
        }
    }

    override stop(): void {
        this.audio.audio.pause();
        this.playGeneration++;
        super.stop();
    }
}
