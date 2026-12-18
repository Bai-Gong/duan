import { describe, expect, it } from "vitest";
import {
  runnable,
  clockTime,
  issueFor,
  presets,
  type SourceEntry,
  type SourceInfo,
} from "./media";

const audio: SourceInfo["tracks"][number] = {
  index: 0,
  kind: "音频",
  codec: "PCM",
  width: null,
  height: null,
  channels: 1,
  sampleRate: 44100,
  decoderIssue: null,
};
const video: SourceInfo["tracks"][number] = {
  ...audio,
  kind: "视频",
  codec: "HEVC",
  index: 1,
  width: 1920,
  height: 1080,
  channels: null,
  sampleRate: null,
  decoderIssue: "暂不支持 HEVC",
};
const source = (...tracks: SourceInfo["tracks"]): SourceEntry => ({
  path: "sample",
  info: { name: "sample", format: "mp4", durationSeconds: 2, tracks },
});

describe("队列预设预检", () => {
  it("视频编码预设需要视频；音频预设可以从 WAV 输出", () => {
    expect(issueFor(source(audio), presets[0])).toContain("视频轨");
    expect(issueFor(source(audio), presets[3])).toBeUndefined();
  });
  it("仅需解码音轨的任务可以跳过不支持的视频轨", () => {
    expect(issueFor(source(video, audio), presets[3])).toBeUndefined();
    expect(issueFor(source(video, audio), presets[2])).toBe("暂不支持 HEVC");
    expect(issueFor(source(video), presets[3])).toContain("音频轨");
  });
  it("保留探测失败信息", () =>
    expect(issueFor({ path: "bad", error: "缺少文件头" }, presets[2])).toBe(
      "缺少文件头",
    ));
  it("以百分之一秒显示媒体时长，在边界正确进位", () => {
    expect(clockTime(null)).toBe("—");
    expect(clockTime(59.999)).toBe("01:00.00");
  });
});

it("批量重试仅处理当前预设可编码的失败和停止项", () => {
  const entries: SourceEntry[] = [
    source(audio),
    { ...source(audio), state: "failed" },
    { ...source(audio), state: "done" },
    { ...source(audio), state: "stopped" },
    { ...source(video), state: "failed" },
    { ...source(audio), state: "running" },
  ];
  const group = { id: 1, name: "A", outputDir: "", preset: 3, entries };
  expect(entries.filter((e) => runnable(group, e, true))).toEqual([entries[1], entries[3]]);
  expect(entries.filter((e) => runnable(group, e))).toEqual([entries[0], entries[1], entries[3]]);
  expect(runnable({ ...group, loading: true }, entries[1], true)).toBe(false);
});
