import { onUnmounted } from 'vue';
import type { GTATunes } from '@gtatunes/rest-dk/types/gtatunes';
import type { GTATunesPlayer } from '@gtatunes/player-dk/types/gtatunes-player-sdk';
import type GTATunesPlayback from '@gtatunes/player-dk/sdk/GTATunesPlayback';
import type { BrowserPlaybackEngine } from './BrowserPlaybackEngine';

function getSong(item: { readonly $type: string }): GTATunes.GameSong | undefined {
    return item.$type.endsWith('.song') ? item as GTATunes.GameSong : undefined;
}

export type UnmountBrowserMediaSession = () => void;
export type BrowserMediaSessionOptions = Partial<{
    /** @default false */
    vueUnmount: boolean
}>;

/** Bind the page's media controls to the same engine used by the on-screen UI. */
export function useBrowserMediaSession<Item extends GTATunesPlayer.GameBroadcastItem>(
    playback: GTATunesPlayback<Item, BrowserPlaybackEngine>,
    /** @deprecated */
    options?: BrowserMediaSessionOptions
): UnmountBrowserMediaSession | undefined {
    options ??= {};
    options.vueUnmount ??= false;

    if (!('mediaSession' in navigator)) {
        return undefined;
    }

    const session = navigator.mediaSession;
    const actions = new Set<MediaSessionAction>();
    let metadataItem: Readonly<Item> | undefined;

    function setAction(action: MediaSessionAction, handler: MediaSessionActionHandler | null): void {
        try {
            session.setActionHandler(action, handler);
            actions.add(action);
        } catch (error) {
            // A browser may expose MediaSession but support only some actions.
            if (!(error instanceof DOMException && error.name === 'NotSupportedError')) {
                console.warn(`Cannot set Media Session action ${action}:`, error);
            }
        }
    }

    function update(): void {
        const { engine, broadcast } = playback;
        const active = engine.state === 'playing' || engine.state === 'static';
        const available = active || engine.state === 'paused';
        const item = available ? broadcast?.currentItem : undefined;

        session.playbackState = active ? 'playing' : available ? 'paused' : 'none';
        if (item && item !== metadataItem && typeof MediaMetadata !== 'undefined') {
            const song = getSong(item);
            session.metadata = new MediaMetadata({
                title: item.name,
                artist: song?.artists.join(', ') ?? '',
                album: '',
                artwork: song?.$type === 'gtatunes.vi.song'
                    ? [{ src: song.cover.big, sizes: '512x512', type: 'image/png' }]
                    : []
            });
            metadataItem = item;
        } else if (!available) {
            session.metadata = null;
            metadataItem = undefined;
        }

        setAction('play', available ? () => engine.resume() : null);
        setAction('pause', available ? () => engine.pause() : null);
        setAction('stop', available ? () => engine.stop() : null);
        setAction('nexttrack', available && broadcast?.nextItem
            ? () => { void broadcast.next().catch(console.error); }
            : null);
        setAction('previoustrack', available && broadcast?.previousItem
            ? () => { void broadcast.previous().catch(console.error); }
            : null);
        // The PCM input is a live stream without a seekable timeline.
        for (const action of ['seekbackward', 'seekforward', 'seekto'] as const) {
            setAction(action, null);
        }
        session.setPositionState(undefined);
    }

    playback.on('item.change', update);
    playback.on('broadcast.change', update);
    playback.engine.on('state.change', update);
    update();

    let unmount = () => {
        playback.off('item.change', update);
        playback.off('broadcast.change', update);
        playback.engine.off('state.change', update);
        for (const action of actions) setAction(action, null);
        session.metadata = null;
        session.playbackState = 'none';
        session.setPositionState(undefined);
    };

    if (options.vueUnmount) {
        onUnmounted(unmount);
    }

    return unmount;
}
