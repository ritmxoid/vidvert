export type ExportQualityLevel = 'eco' | 'standard' | 'ultra' | 'extreme';
export type TargetResolution = '720p' | '900p' | '1080p';

export interface ExportQualityConfig {
  id: ExportQualityLevel;
  label: string;
  shortLabel: string;
  resolution: TargetResolution;
  bitrate: number;
  fps: number;
  audioBitrate: number;
  audioBitrateLabel: string;
  isDefault?: boolean;
}

export const EXPORT_QUALITY_CONFIGS: Record<ExportQualityLevel, ExportQualityConfig> = {
  eco: {
    id: 'eco',
    label: 'Эконом',
    shortLabel: '720p • 4.5M • 30fps',
    resolution: '720p',
    bitrate: 4_500_000,
    fps: 30,
    audioBitrate: 128_000,
    audioBitrateLabel: '128k',
  },
  standard: {
    id: 'standard',
    label: 'Стандарт',
    shortLabel: '900p • 9M • 30fps',
    resolution: '900p',
    bitrate: 9_000_000,
    fps: 30,
    audioBitrate: 192_000,
    audioBitrateLabel: '192k',
    isDefault: true,
  },
  ultra: {
    id: 'ultra',
    label: 'Ультра',
    shortLabel: '1080p • 20M • 60fps',
    resolution: '1080p',
    bitrate: 20_000_000,
    fps: 60,
    audioBitrate: 320_000,
    audioBitrateLabel: '320k',
  },
  extreme: {
    id: 'extreme',
    label: 'Экстрим',
    shortLabel: '1080p • 36M • 60fps',
    resolution: '1080p',
    bitrate: 36_000_000,
    fps: 60,
    audioBitrate: 320_000,
    audioBitrateLabel: '320k',
  },
};

export const EXPORT_QUALITY_LEVELS: ExportQualityLevel[] = ['eco', 'standard', 'ultra', 'extreme'];

export const DEFAULT_EXPORT_QUALITY: ExportQualityLevel = 'standard';

export function getActiveExportConfig(level?: ExportQualityLevel): ExportQualityConfig {
  if (level && EXPORT_QUALITY_CONFIGS[level]) {
    return EXPORT_QUALITY_CONFIGS[level];
  }
  return EXPORT_QUALITY_CONFIGS[DEFAULT_EXPORT_QUALITY];
}

export function getResolutionForAspect(
  aspectRatio: '9:16' | '1:1' | '16:9',
  resolution: TargetResolution
): { width: number; height: number; aspectClass: string } {
  if (aspectRatio === '16:9') {
    const dims =
      resolution === '720p'
        ? { width: 1280, height: 720 }
        : resolution === '900p'
        ? { width: 1600, height: 900 }
        : { width: 1920, height: 1080 };
    return { ...dims, aspectClass: 'aspect-video' };
  }

  if (aspectRatio === '1:1') {
    const side = resolution === '720p' ? 720 : resolution === '900p' ? 900 : 1080;
    return { width: side, height: side, aspectClass: 'aspect-square' };
  }

  // 9:16
  const dims =
    resolution === '720p'
      ? { width: 720, height: 1280 }
      : resolution === '900p'
      ? { width: 900, height: 1600 }
      : { width: 1080, height: 1920 };
  return { ...dims, aspectClass: 'aspect-[9/16]' };
}
