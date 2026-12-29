OUTPUT=./public/assets

rm "$OUTPUT/ogg-decoder.worker.js" "$OUTPUT/pcm-player.worklet.js"

cp node_modules/@gtatunes/browser-player/dist/assets/ogg-decoder.worker-*.js "$OUTPUT/ogg-decoder.worker.js"
cp node_modules/@gtatunes/browser-player/dist/assets/pcm-player.worklet-*.js "$OUTPUT/pcm-player.worklet.js"
