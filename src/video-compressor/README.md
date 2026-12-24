# Video compressor

Shrinks large videos on your device before Zam uploads them. Attach a video as
usual: the first half of its progress bar is the compression, the second half
is the upload. You can keep typing meanwhile.

The result is an H.264 MP4 of up to 1080p at 30 fps, which every platform Zam
runs on can play. Larger videos are scaled down and smaller ones keep their
size. AAC sound is copied unchanged; other sound is converted to AAC.

## Settings

| Setting                          | Default   |                                                                          |
| -------------------------------- | --------- | ------------------------------------------------------------------------ |
| Compress videos before uploading | on        |                                                                          |
| Only videos larger than          | 10 MB     |                                                                          |
| Quality                          | Balanced  | Up to 1.8, 3 or 6 Mbit/s at 1080p. Still pictures use less.              |
| Your upload speed                | 20 Mbit/s | Used to tell when compressing isn't worth the wait. 0 always compresses. |

## When the original is sent

- The device or browser has no H.264 encoder, or can't read the video.
- The video is HDR. The encoder would wash out its colours.
- The video can be transparent, which H.264 doesn't support.
- The compressed copy wouldn't be at least a quarter smaller.
- From three seconds in, finishing the compression looks slower than uploading
  the original at your upload speed.

Zam's console says which one it was. To send a video untouched, turn the
plugin's switch off first.

## How it works

`src/main.ts` registers with `zam.messages.transformOutgoingFile`.
`src/plan.ts` holds the size, bitrate and time decisions. `src/compress.ts`
runs [Mediabunny](https://mediabunny.dev), which encodes with the browser's own
WebCodecs encoder, on the GPU where there is one.
