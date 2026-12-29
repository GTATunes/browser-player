# @gtatunes/browser-player

The browser implementation for [`@gtatunes/player-dk`](https://github.com/gtatunes/player-dk)

*It's also recommended to read the documentation for both [`@gtatunes/rest-dk`](https://github.com/gtatunes/rest-dk) & [`@gtatunes/player-dk`](https://github.com/gtatunes/player-dk)*

## Installation

Update your `package.json` and append the following package definition.

```JSON
{
    "dependencies": {
        "@gtatunes/browser-player": "github:gtatunes/browser-player#v0.0.1-prerelease"
    }
}
```

```bash
npm install @gtatunes/browser-player # soon™
```

## Worker Script Proxy

Before using the Browser Player implementation you need to proxy (or host) the browser worker scripts. These scripts are for handling low level audio tasks.

The `install-gtatunes-browser-player-workers.sh` script can be utilized for creating a workflow to handle updating these scripts.

## Setup

```ts
const rest = createGTATunesRestSDK({
    host: 'https://cmdstr.dev'
}); // see @gtatunes/rest-dk

const player = createGTATunesPlayer(
    rest
); // see @gtatunes/player-dk

const audioDriver = new BrowserAudioDriver(
    undefined, // You can provide your own HTMLAudioElement if you want, otherwise the AudioDriver will initialize one for you
    '/assets/gtatunes/pcm-player.worklet.js' // PCM worklet proxy (see #worker-script-proxy)
);

const engine = new BrowserPlaybackEngine(
    new BrowserOggDecoder(
        '/assets/ogg-decoder.worker.js' // OGG decoder worker proxy (see #worker-script-proxy)
    ),
    audioDriver,
    new GTATunesAudioController()
);

const playback = new GTATunesPlayback<
    GTATunesPlayer.SanAndreas.BroadcastItem, // The GTATunesPlayer namespace provides a generic "BroadcastItem" for all games
    typeof engine
>(engine, player);
```

## BrowserAudioDriver

This implementation provides two properties...

- `audio` - [HTMLAudioElement](https://developer.mozilla.org/en-US/docs/Web/API/HTMLAudioElement)
- `context` - [AudioContext](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext)

## BrowserPlaybackEngine

This implementation forwards properties from `BrowserAudioDriver`

- `audioEl` - [HTMLAudioElement](https://developer.mozilla.org/en-US/docs/Web/API/HTMLAudioElement)
- `context` - [AudioContext](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext)

## MediaSession

There is a composable for syncing the playback state with the [`mediaSession`](https://developer.mozilla.org/en-US/docs/Web/API/MediaSession).

*This composable has only been tested with Vue 3*

```ts
let unmountMediaSession: (() => void) | undefined = useBrowserMediaSession(
    playback
);

onUnmounted(() => {
    if (unmountMediaSession !== undefined) {
        unmountMediaSession();
    }
});

// You must remount the mediaSession when the broadcast changes
// if the item changes, you do not need to remount the mediaSession
playback.on('broadcast.change', () => {
    if (unmountMediaSession !== undefined) {
        unmountMediaSession();
    }

    unmountMediaSession = useBrowserMediaSession(playback);
});
```
