# Test fixture attribution

- `jfk.m4a`: John F. Kennedy's inaugural address, 20 January 1961, the 11-second excerpt that
  OpenAI's Whisper repository ships as `tests/jfk.flac`, re-encoded to mono AAC. A work of the
  United States government, in the public domain.
- `silence.m4a`: five seconds of generated digital silence (`ffmpeg -f lavfi -i anullsrc`).
- `timecode-30fps.mov`: one second of generated test video with a `tmcd` track at 01:02:03:04, made
  for this project:
  `ffmpeg -f lavfi -i testsrc=size=64x64:rate=30:duration=1 -timecode 01:02:03:04 -c:v libx264 -pix_fmt yuv420p -an timecode-30fps.mov`.
- `bext-timereference.wav`: 0.1 s of generated 440 Hz tone with a Broadcast Wave `bext`
  TimeReference of 172824000 samples (3600.5 s at 48 kHz), made for this project:
  `ffmpeg -f lavfi -i "sine=frequency=440:duration=0.1:sample_rate=48000" -c:a pcm_s16le -ac 1 -write_bext 1 -metadata time_reference=172824000 bext-timereference.wav`.
