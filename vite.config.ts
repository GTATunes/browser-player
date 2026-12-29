import { defineConfig } from 'vite';
import dts from 'vite-plugin-dts';

export default defineConfig({
    plugins: [
        dts({
            entryRoot: 'src',
            outDirs: 'dist/types',
            insertTypesEntry: true,
        }),
    ],
    build: {
        lib: {
            // entry: 'src/index.ts',
            entry: {
                index: 'src/index.ts',
                BrowserAudioDriver: 'src/BrowserAudioDriver.ts',
                BrowserOggDecoder: 'src/BrowserOggDecoder.ts',
                BrowserPlaybackEngine: 'src/BrowserPlaybackEngine.ts',
                useBrowserMediaSession: 'src/useBrowserMediaSession.ts',
            },
            formats: ['es'],
            fileName: 'index',
        },
        target: 'es2022',
        sourcemap: true,
        minify: true,
        rollupOptions: {
            external: ['ofetch', 'vue', /^@vue\//, /^@gtatunes\//, '@wasm-audio-decoders/ogg-vorbis', 'ogg-opus-decoder'],
            output: {
                entryFileNames: '[name].js',
            },
        },
    },
});