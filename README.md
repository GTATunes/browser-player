# @gtatunes/browser-player

The browser implementation for [`@gtatunes/player-dk`](https://github.com/gtatunes/player-dk).

*It's also recommended to read the documentation for [`@gtatunes/rest-dk`](https://github.com/gtatunes/rest-dk) and [`@gtatunes/player-dk`](https://github.com/gtatunes/player-dk).*

## Installation

Add the following package definition to your `package.json`:

```json
{
    "dependencies": {
        "@gtatunes/browser-player": "github:gtatunes/browser-player#v0.0.3-prerelease"
    }
}
```

```bash
npm install @gtatunes/browser-player # soon™
```

## Worker Script Proxy

Before using the Browser Player implementation, you must proxy (or host) the browser worker scripts. These scripts handle low-level audio processing tasks.

The `install-gtatunes-browser-player-workers.sh` script can be used to automate the installation and updating of these scripts as part of your deployment workflow.

## Setup

```ts
const rest = createGTATunesRestSDK({
    host: 'https://cmdstr.dev'
}); // see @gtatunes/rest-dk

const player = createGTATunesPlayer(
    rest
); // see @gtatunes/player-dk

const audioDriver = new BrowserAudioDriver(
    undefined, // Optionally provide your own HTMLAudioElement; otherwise, the driver will create one.
    '/assets/gtatunes/pcm-player.worklet.js' // PCM worklet proxy (see #worker-script-proxy)
);

const engine = new BrowserPlaybackEngine(
    new BrowserOggDecoder(
        '/assets/gtatunes/ogg-decoder.worker.js' // OGG decoder worker proxy (see #worker-script-proxy)
    ),
    audioDriver,
    new GTATunesAudioController()
);

const playback = new GTATunesPlayback<
    GTATunesPlayer.SanAndreas.BroadcastItem, // The GTATunesPlayer namespace provides a generic BroadcastItem type for all games.
    typeof engine
>(engine, player);
```

## BrowserAudioDriver

This implementation exposes two properties:

- `audio` - [HTMLAudioElement](https://developer.mozilla.org/en-US/docs/Web/API/HTMLAudioElement)
- `context` - [AudioContext](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext)

## BrowserPlaybackEngine

This implementation forwards the following properties from `BrowserAudioDriver`:

- `audioEl` - [HTMLAudioElement](https://developer.mozilla.org/en-US/docs/Web/API/HTMLAudioElement)
- `context` - [AudioContext](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext)

## MediaSession

A composable is provided for synchronizing playback state with the browser's [`mediaSession` API](https://developer.mozilla.org/en-US/docs/Web/API/MediaSession).

*This composable has only been tested with Vue 3.*

```ts
let unmountMediaSession: (() => void) | undefined = useBrowserMediaSession(
    playback
);

onUnmounted(() => {
    if (unmountMediaSession !== undefined) {
        unmountMediaSession();
    }
});

// You must remount the MediaSession whenever the broadcast changes.
// Individual broadcast items changing does not require a remount.
playback.on('broadcast.change', () => {
    if (unmountMediaSession !== undefined) {
        unmountMediaSession();
    }

    unmountMediaSession = useBrowserMediaSession(playback);
});
```