import { ArrayBufferTarget, Muxer as Mp4Muxer } from 'mp4-muxer';

export interface LiveMp4SessionConfig {
  width: number;
  height: number;
  fps: number;
  videoBitrate: number;
  audioBitrate: number;
  includeAudio: boolean;
  sampleRate?: number;
  numberOfChannels?: number;
}

export interface LiveMp4Session {
  pushVideoFrame: (canvas: HTMLCanvasElement, activeElapsedMs: number) => void;
  pushAudioSamples: (channel0: Float32Array, channel1: Float32Array | null) => void;
  finish: () => Promise<Blob>;
  cancel: () => void;
}

async function checkAvcSupport(
  codec: string,
  width: number,
  height: number,
  fps: number,
  bitrate: number
): Promise<boolean> {
  if (typeof VideoEncoder === 'undefined') return false;
  try {
    const res = await VideoEncoder.isConfigSupported({
      codec,
      width,
      height,
      bitrate,
      framerate: fps,
      hardwareAcceleration: 'prefer-hardware',
    });
    if (res.supported) return true;
  } catch {}
  try {
    const res = await VideoEncoder.isConfigSupported({
      codec,
      width,
      height,
      bitrate,
      framerate: fps,
    });
    return !!res.supported;
  } catch {
    return false;
  }
}

export async function findSupportedAvcCodec(
  width: number,
  height: number,
  fps: number,
  bitrate: number
): Promise<string | null> {
  // Prefer Main/High profiles compatible with iOS Photos, QuickTime, Android, and desktop
  const candidates = [
    'avc1.4d002a', // Main 4.2 (supports up to 1080p60)
    'avc1.64002a', // High 4.2
    'avc1.4d0033', // Main 5.1
    'avc1.640033', // High 5.1
    'avc1.4d0028', // Main 4.0
    'avc1.640028', // High 4.0
    'avc1.42002a', // Baseline 4.2
    'avc1.420028', // Baseline 4.0
    'avc1.42e02a', // Constrained Baseline 4.2
    'avc1.42001f', // Baseline 3.1
  ];
  for (const codec of candidates) {
    if (await checkAvcSupport(codec, width, height, fps, bitrate)) {
      return codec;
    }
  }
  return null;
}

export async function checkAacEncoderSupport(
  sampleRate: number,
  numberOfChannels: number,
  audioBitrate: number
): Promise<boolean> {
  if (typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') {
    return false;
  }
  try {
    const res = await AudioEncoder.isConfigSupported({
      codec: 'mp4a.40.2',
      sampleRate,
      numberOfChannels: Math.min(2, Math.max(1, numberOfChannels)),
      bitrate: audioBitrate,
    });
    return !!res.supported;
  } catch {
    return false;
  }
}

/**
 * Creates a real-time WebCodecs H.264 + AAC MP4 recording session with fastStart ('in-memory').
 * Produces universal, iOS/iPhone-compatible MP4 files 100% offline with ~35 KB bundle overhead.
 * Returns null if WebCodecs H.264/AAC is not supported by the current browser so caller can fall back cleanly.
 */
export async function createLiveMp4Session(
  config: LiveMp4SessionConfig
): Promise<LiveMp4Session | null> {
  if (
    typeof VideoEncoder !== 'function' ||
    typeof VideoFrame !== 'function'
  ) {
    return null;
  }

  // H.264 yuv420p requires even width and height
  const width = Math.max(2, Math.round(config.width / 2) * 2);
  const height = Math.max(2, Math.round(config.height / 2) * 2);
  const fps = Math.max(1, config.fps);

  const avcCodec = await findSupportedAvcCodec(width, height, fps, config.videoBitrate);
  if (!avcCodec) {
    return null;
  }

  const sampleRate = config.sampleRate || 48000;
  const numberOfChannels = Math.min(2, Math.max(1, config.numberOfChannels || 2));
  let enableAudio = config.includeAudio;
  if (enableAudio) {
    const aacOk = await checkAacEncoderSupport(sampleRate, numberOfChannels, config.audioBitrate);
    if (!aacOk) {
      // Fall back to MediaRecorder if native AAC WebCodecs is unavailable (e.g. Linux Chromium)
      return null;
    }
  }

  const muxer = new Mp4Muxer({
    target: new ArrayBufferTarget(),
    video: {
      codec: 'avc',
      width,
      height,
      frameRate: fps,
    },
    audio: enableAudio
      ? {
          codec: 'aac',
          numberOfChannels,
          sampleRate,
        }
      : undefined,
    fastStart: 'in-memory',
    firstTimestampBehavior: 'offset',
  });

  let encoderError: Error | null = null;
  let finalized = false;
  let cancelled = false;

  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => {
      if (!cancelled) {
        muxer.addVideoChunk(chunk, meta);
      }
    },
    error: (err) => {
      console.warn('[WebCodecs VideoEncoder] error:', err);
      encoderError = err instanceof Error ? err : new Error(String(err));
    },
  });

  videoEncoder.configure({
    codec: avcCodec,
    width,
    height,
    bitrate: config.videoBitrate,
    framerate: fps,
    latencyMode: 'realtime',
  });

  let audioEncoder: AudioEncoder | null = null;
  if (enableAudio) {
    audioEncoder = new AudioEncoder({
      output: (chunk, meta) => {
        if (!cancelled) {
          muxer.addAudioChunk(chunk, meta);
        }
      },
      error: (err) => {
        console.warn('[WebCodecs AudioEncoder] error:', err);
      },
    });
    audioEncoder.configure({
      codec: 'mp4a.40.2',
      numberOfChannels,
      sampleRate,
      bitrate: config.audioBitrate,
    });
  }

  const frameIntervalMs = 1000 / fps;
  const frameDurationUs = Math.round(1_000_000 / fps);
  let nextFrameAtMs = 0;
  let lastVideoTsUs = -1;
  let frameIndex = 0;
  let encodedAudioSamples = 0;

  return {
    pushVideoFrame(canvas: HTMLCanvasElement, activeElapsedMs: number) {
      if (finalized || cancelled || encoderError || videoEncoder.state !== 'configured') return;
      if (activeElapsedMs < nextFrameAtMs - 1.5) return;

      // Advance frame pacing target without bursting on tab/CPU stalls
      if (activeElapsedMs - nextFrameAtMs > frameIntervalMs * 2) {
        nextFrameAtMs = activeElapsedMs + frameIntervalMs;
      } else {
        nextFrameAtMs += frameIntervalMs;
      }

      if (videoEncoder.encodeQueueSize >= 8) return;

      let tsUs = Math.max(0, Math.round(activeElapsedMs * 1000));
      if (tsUs <= lastVideoTsUs) {
        tsUs = lastVideoTsUs + 1;
      }
      lastVideoTsUs = tsUs;

      const videoFrame = new VideoFrame(canvas, {
        timestamp: tsUs,
        duration: frameDurationUs,
      });

      const isKeyFrame = frameIndex % (fps * 2) === 0;
      try {
        videoEncoder.encode(videoFrame, { keyFrame: isKeyFrame });
        frameIndex++;
      } finally {
        videoFrame.close();
      }
    },

    pushAudioSamples(channel0: Float32Array, channel1: Float32Array | null) {
      if (finalized || cancelled || !audioEncoder || audioEncoder.state !== 'configured') return;
      const numFrames = channel0.length;
      if (numFrames <= 0) return;

      const chCount = numberOfChannels;
      const planar = new Float32Array(numFrames * chCount);
      planar.set(channel0, 0);
      if (chCount > 1) {
        planar.set(channel1 || channel0, numFrames);
      }

      const tsUs = Math.round((encodedAudioSamples / sampleRate) * 1_000_000);
      encodedAudioSamples += numFrames;

      const audioData = new AudioData({
        format: 'f32-planar',
        sampleRate,
        numberOfFrames: numFrames,
        numberOfChannels: chCount,
        timestamp: tsUs,
        data: planar,
      });

      try {
        audioEncoder.encode(audioData);
      } finally {
        audioData.close();
      }
    },

    async finish(): Promise<Blob> {
      finalized = true;
      if (cancelled) {
        throw new Error('Запись отменена');
      }
      if (encoderError) {
        throw encoderError;
      }

      if (videoEncoder.state === 'configured') {
        await videoEncoder.flush();
      }
      if (videoEncoder.state !== 'closed') {
        videoEncoder.close();
      }

      if (audioEncoder) {
        if (audioEncoder.state === 'configured') {
          await audioEncoder.flush();
        }
        if (audioEncoder.state !== 'closed') {
          audioEncoder.close();
        }
      }

      muxer.finalize();
      const buffer = muxer.target.buffer;
      if (!buffer || buffer.byteLength === 0) {
        throw new Error('MP4 muxer produced an empty file');
      }
      return new Blob([buffer], { type: 'video/mp4' });
    },

    cancel() {
      cancelled = true;
      finalized = true;
      try {
        if (videoEncoder.state !== 'closed') videoEncoder.close();
      } catch {}
      try {
        if (audioEncoder && audioEncoder.state !== 'closed') audioEncoder.close();
      } catch {}
    },
  };
}
