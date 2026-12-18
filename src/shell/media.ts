export interface SourceInfo {
  name: string;
  format: string;
  durationSeconds: number | null;
  tracks: {
    index: number;
    kind: string;
    codec: string;
    width: number | null;
    height: number | null;
    sampleRate: number | null;
    channels: number | null;
    decoderIssue: string | null;
  }[];
}

export const presets = [
  {
    id: "hd1080",
    name: "H.264 · 1080p",
    detail: "日常视频发布",
    format: "MP4",
    size: "1920 × 1080",
    video: true,
  },
  {
    id: "hd720",
    name: "H.264 · 720p",
    detail: "小尺寸传递",
    format: "MP4",
    size: "1280 × 720",
    video: true,
  },
  {
    id: "original",
    name: "H.264 · 原始尺寸",
    detail: "保持源尺寸",
    format: "MP4",
    size: "跟随源文件",
    video: true,
  },
  {
    id: "audio",
    name: "AAC · 音频",
    detail: "音轨导出",
    format: "M4A",
    size: "48 kHz",
    video: false,
  },
] as const;
export type Preset = (typeof presets)[number];

export interface SourceEntry {
  path: string;
  info?: SourceInfo;
  error?: string;
  thumbnail?: string;
  state?: "running" | "done" | "failed" | "stopped";
  result?: string;
}

export interface QueueGroup {
  id: number;
  name: string;
  preset: number;
  outputDir: string;
  entries: SourceEntry[];
  loading?: boolean;
  dialogError?: string;
}

export function trackSummary(track: SourceInfo["tracks"][number]): string {
  return [
    track.codec,
    track.width && track.height ? `${track.width} × ${track.height}` : null,
    track.sampleRate ? `${track.sampleRate / 1000} kHz` : null,
    track.channels ? `${track.channels} 声道` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function issueFor(
  entry: SourceEntry,
  preset: Preset,
): string | undefined {
  if (!entry.info) return entry.error || "无法读取素材";
  const videos = entry.info.tracks.filter((t) => t.kind === "视频");
  const audios = entry.info.tracks.filter((t) => t.kind === "音频");
  if (preset.video && videos.length !== 1)
    return "视频预设需要一条视频轨；纯音频请选择 AAC 预设";
  if (!preset.video && audios.length === 0) return "AAC 预设需要一条音频轨";
  return (
    [...(preset.video ? videos : []), ...audios].find((t) => t.decoderIssue)
      ?.decoderIssue ?? undefined
  );
}

export function clockTime(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds)) return "—";
  const total = Math.max(0, Math.round(seconds * 100));
  return `${String(Math.floor(total / 6000)).padStart(2, "0")}:${String(Math.floor(total / 100) % 60).padStart(2, "0")}.${String(total % 100).padStart(2, "0")}`;
}

export function canRetry(entry: SourceEntry): boolean {
  return entry.state === "failed" || entry.state === "stopped";
}

export function runnable(group: QueueGroup, entry: SourceEntry, retryOnly = false): boolean {
  return !group.loading &&
    (canRetry(entry) || (!retryOnly && !entry.state)) &&
    !issueFor(entry, presets[group.preset]);
}
