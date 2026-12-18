import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open } from "@tauri-apps/plugin-dialog";
import { applyResolvedTheme, applyNativeTheme } from "@baigong/fang/glass";
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  ArrowRight,
  AudioLines,
  Check,
  ChevronDown,
  ChevronRight,
  File,
  FileVideo,
  Folder,
  FolderOpen,
  Headphones,
  Image as ImageIcon,
  ListVideo,
  Moon,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  Square,
  Sun,
  TriangleAlert,
  X,
} from "lucide-react";
import { PanelDivider } from "./PanelDivider";
import {
  canRetry,
  runnable,
  clockTime,
  issueFor,
  presets,
  trackSummary,
  type QueueGroup,
  type SourceEntry,
  type SourceInfo,
} from "./media";

type Page = "queue" | "presets";
type Focus = { group: number; path: string };
type Progress = { processedUs: number; totalUs: number };
type Activity = Focus & {
  id: number;
  name: string;
  preset: string;
  directory: string;
  progress: Progress;
};
const createGroup = (id: number): QueueGroup => ({
  id,
  name: `分组 ${id}`,
  preset: 0,
  outputDir: "",
  entries: [],
});
const filename = (entry: SourceEntry) =>
  entry.info?.name ?? entry.path.split(/[\\/]/).pop() ?? entry.path;

const stateLabels = {
  running: "正在编码",
  done: "已完成",
  failed: "失败",
  stopped: "已停止",
} as const;

function PanelTitle({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: string;
  children?: ReactNode;
}) {
  return (
    <header className="panel-title">
      <strong>{title}</strong>
      {aside && <span>{aside}</span>}
      <div className="push" />
      {children}
    </header>
  );
}
function Thumb({
  entry,
  large = false,
}: {
  entry?: Pick<SourceEntry, "thumbnail" | "info">;
  large?: boolean;
}) {
  const Icon = entry?.info?.tracks.some((t) => t.kind === "视频")
    ? FileVideo
    : entry
      ? AudioLines
      : ImageIcon;
  return (
    <span className={`thumb ${large ? "large" : ""}`}>
      {entry?.thumbnail ? (
        <img src={entry.thumbnail} alt="素材首帧" />
      ) : (
        <Icon size={large ? 32 : 19} />
      )}
    </span>
  );
}

export function AppShell() {
  const [page, setPage] = useState<Page>("queue");
  const [dark, setDark] = useState(true);
  const [menu, setMenu] = useState("");
  const [groups, setGroups] = useState<QueueGroup[]>([createGroup(1)]);
  const [activeId, setActiveId] = useState(1);
  const [focus, setFocus] = useState<Focus | null>(null);
  const [selected, setSelected] = useState(0);
  const [filter, setFilter] = useState("全部");
  const [query, setQuery] = useState("");
  const [details, setDetails] = useState(true);
  const [leftWidth, setLeftWidth] = useState(242),
    [rightWidth, setRightWidth] = useState(384);
  const [collapsed, setCollapsed] = useState<number[]>([]);
  const [activity, setActivity] = useState<Activity | null>(null);
  const [running, setRunning] = useState(false),
    [pausing, setPausing] = useState(false);
  const [logTab, setLogTab] = useState(false),
    [notice, setNotice] = useState("");
  const [logs, setLogs] = useState<string[]>([]);
  const [logFilter, setLogFilter] = useState("");
  const visibleLogs = logs.filter(line => line.startsWith(logFilter));
  const nextGroup = useRef(2),
    nextJob = useRef(1),
    working = useRef(false),
    pauseRequested = useRef(false),
    activeJob = useRef(0);
  const thumbs = useRef(new Set<string>());
  const fileMenu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const all = thumbs.current;
    return () => {
      for (const url of all) URL.revokeObjectURL(url);
    };
  }, []);
  useEffect(() => {
    const theme = dark ? "dark" : "light";
    applyResolvedTheme(theme);
    void applyNativeTheme(
      theme,
      isTauri() ? (v) => getCurrentWindow().setTheme(v) : undefined,
    ).catch(console.warn);
  }, [dark]);
  useEffect(() => {
    if (!menu) return;
    const close = (event: PointerEvent) => {
      if (!fileMenu.current?.contains(event.target as Node)) setMenu("");
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenu("");
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", escape);
    };
  }, [menu]);
  const active = groups.find((g) => g.id === activeId) ?? groups[0];
  const entry =
    focus?.group === active.id
      ? active.entries.find((e) => e.path === focus.path)
      : undefined;
  const count = groups.reduce((n, g) => n + g.entries.length, 0);
  const ready = groups.some((g) => g.entries.some((e) => runnable(g, e)));
  const retries = groups.reduce(
    (n, g) => n + g.entries.filter((e) => canRetry(e) && runnable(g, e)).length,
    0,
  );
  const completed = groups.some((g) => g.entries.some((e) => e.state === "done"));
  const preset = presets[page === "queue" ? active.preset : selected];
  const setGroup = (
    id: number,
    patch: Partial<Omit<QueueGroup, "entries" | "id">>,
  ) =>
    setGroups((gs) =>
      gs.map((g) => {
        if (g.id !== id) return g;
        const reset =
          (patch.preset !== undefined && patch.preset !== g.preset) ||
          (patch.outputDir !== undefined && patch.outputDir !== g.outputDir);
        return {
          ...g,
          ...patch,
          entries: reset
            ? g.entries.map((e) => canRetry(e) ? e : {
                ...e, state: undefined, result: undefined,
              })
            : g.entries,
        };
      }),
    );
  const setEntry = (id: number, path: string, patch: Partial<SourceEntry>) =>
    setGroups((gs) =>
      gs.map((g) =>
        g.id !== id
          ? g
          : {
              ...g,
              entries: g.entries.map((e) =>
                e.path === path ? { ...e, ...patch } : e,
              ),
            },
      ),
    );
  const selectGroup = (id: number) => {
    setActiveId(id);
    setFocus(null);
    setDetails(true);
  };
  const addGroup = () => {
    const id = nextGroup.current++;
    setGroups((gs) => [...gs, createGroup(id)]);
    selectGroup(id);
    setPage("queue");
  };
  async function addSources(group = active) {
    if (!isTauri() || group.loading || working.current) return;
    setGroup(group.id, { loading: true, dialogError: undefined });
    setPage("queue");
    try {
      const paths = await open({
        multiple: true,
        title: `导入素材到${group.name}`,
        filters: [
          { name: "媒体素材", extensions: ["mp4", "mov", "m4a", "wav"] },
        ],
      });
      const existing = new Set(group.entries.map((e) => e.path));
      for (const path of new Set(paths ?? [])) {
        if (existing.has(path)) continue;
        const item: SourceEntry = { path };
        try {
          item.info = await invoke<SourceInfo>("inspect_media", { path });
        } catch (error) {
          item.error = String(error);
        }
        setGroups((gs) =>
          gs.map((g) =>
            g.id === group.id ? { ...g, entries: [...g.entries, item] } : g,
          ),
        );
        setActiveId(group.id);
        setFocus({ group: group.id, path });
        setDetails(true);
        if (
          item.info?.tracks.some((t) => t.kind === "视频" && !t.decoderIssue)
        ) {
          try {
            const png = await invoke<ArrayBuffer>("thumbnail", { path });
            const url = URL.createObjectURL(
              new Blob([png], { type: "image/png" }),
            );
            thumbs.current.add(url);
            setEntry(group.id, path, { thumbnail: url });
          } catch {
            /* Probe metadata remains valid when frame decoding fails. */
          }
        }
      }
    } catch (error) {
      setGroup(group.id, { dialogError: String(error) });
    } finally {
      setGroup(group.id, { loading: false });
    }
  }
  const removeMatching = (matches: (g: QueueGroup, e: SourceEntry) => boolean) => {
    if (working.current || groups.some((g) => g.loading)) return;
    for (const g of groups) {
      for (const e of g.entries) {
        if (!matches(g, e)) continue;
        if (e.thumbnail) {
          URL.revokeObjectURL(e.thumbnail);
          thumbs.current.delete(e.thumbnail);
        }
        if (focus?.group === g.id && focus.path === e.path) setFocus(null);
        if (activity?.group === g.id && activity.path === e.path) setActivity(null);
      }
    }
    setGroups((gs) => gs.map((g) => ({
      ...g,
      entries: g.entries.filter((e) => !matches(g, e)),
    })));
  };
  const remove = () => removeMatching((g, e) => g.id === active.id && e.path === entry?.path);
  const clearDone = () => removeMatching((_, e) => e.state === "done");
  async function chooseDir() {
    const id = active.id;
    try {
      const dir = await open({ directory: true, title: "选择分组的输出目录" });
      if (typeof dir === "string") setGroup(id, { outputDir: dir });
    } catch (e) {
      setNotice(String(e));
    }
  }
  async function start(only?: Focus | "retry") {
    if (working.current || !ready || !isTauri()) return;
    const targetGroups = only && only !== "retry"
      ? groups.filter((group) => group.id === only.group && !group.loading)
      : groups;
    working.current = true;
    pauseRequested.current = false;
    setRunning(true);
    setPausing(false);
    setLogTab(false);
    try {
      for (const g of targetGroups) {
        for (const e of g.entries) {
          if (pauseRequested.current) break;
          if (only && only !== "retry" && e.path !== only.path) continue;
          if (!runnable(g, e, !!only)) continue;
          const id = nextJob.current++;
          activeJob.current = id;
          setActivity({
            id,
            group: g.id,
            path: e.path,
            name: filename(e),
            preset: presets[g.preset].name,
            directory: g.outputDir || "源文件目录",
            progress: { processedUs: 0, totalUs: 0 },
          });
          setEntry(g.id, e.path, { state: "running", result: undefined });
          const events = new Channel<Progress>();
          events.onmessage = (p) =>
            setActivity((a) => (a?.id === id ? { ...a, progress: p } : a));
          try {
            const output = await invoke<string>("encode_job", {
              jobId: id,
              source: e.path,
              directory: g.outputDir,
              preset: presets[g.preset].id,
              events,
            });
            setEntry(g.id, e.path, { state: "done", result: output });
            setLogs((log) => [...log, `已完成　${filename(e)} → ${output}`]);
            setActivity((a) =>
              a?.id === id
                ? { ...a, progress: { processedUs: 1, totalUs: 1 } }
                : a,
            );
          } catch (err) {
            const text = String(err);
            const stopped = /cancelled|任务已停止/.test(text);
            setEntry(g.id, e.path, {
              state: stopped ? "stopped" : "failed",
              result: text,
            });
            setLogs((log) => [
              ...log,
              `${stopped ? "已停止" : "失败"}　${filename(e)} · ${text}`,
            ]);
          } finally {
            activeJob.current = 0;
          }
        }
        if (pauseRequested.current) break;
      }
    } finally {
      working.current = false;
      setRunning(false);
      setPausing(false);
    }
  }
  function pause() {
    pauseRequested.current = !pauseRequested.current;
    setPausing(pauseRequested.current);
  }
  async function stop() {
    pauseRequested.current = true;
    setPausing(true);
    const id = activeJob.current;
    if (id)
      try {
        await invoke("stop_job", { jobId: id });
      } catch (e) {
        setNotice(String(e));
      }
  }
  const cmd = (f: () => void) => () => {
    setMenu("");
    f();
  };
  const toggleCollapse = (id: number) =>
    setCollapsed((xs) =>
      xs.includes(id) ? xs.filter((v) => v !== id) : [...xs, id],
    );
  const percent = activity?.progress.totalUs
    ? Math.round(
        100 *
          Math.min(
            1,
            activity.progress.processedUs / activity.progress.totalUs,
          ),
      )
    : 0;
  const busy = groups.some((g) => g.loading) || running;
  const importDisabled = !isTauri() || busy;
  const currentState =
    activity &&
    groups
      .find((g) => g.id === activity.group)
      ?.entries.find((e) => e.path === activity.path)?.state;
  const currentReason = entry && issueFor(entry, presets[active.preset]);
  const groupMenu = (
    <>
      <label>
        分组名称
        <input
          value={active.name}
          disabled={running}
          onChange={(e) => setGroup(active.id, { name: e.target.value })}
          onBlur={() => {
            if (!active.name.trim())
              setGroup(active.id, { name: `分组 ${active.id}` });
          }}
        />
      </label>
      <label>
        输出预设
        <select
          value={active.preset}
          disabled={running}
          onChange={(e) =>
            setGroup(active.id, { preset: Number(e.target.value) })
          }
        >
          {presets.map((p, i) => (
            <option key={p.id} value={i}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        输出目录
        <input
          value={active.outputDir}
          disabled={running}
          placeholder="源文件目录"
          onChange={(e) => setGroup(active.id, { outputDir: e.target.value })}
        />
      </label>
      <button disabled={!isTauri() || running} onClick={() => void chooseDir()}>
        <FolderOpen size={15} />
        选择输出目录
      </button>
      {groups.length > 1 && (
        <button
          disabled={busy || !!active.entries.length}
          onClick={() => {
            setGroups((gs) => gs.filter((g) => g.id !== active.id));
            selectGroup(groups.find((g) => g.id !== active.id)!.id);
          }}
        >
          移除空分组
        </button>
      )}
    </>
  );
  return (
    <div
      className={`app-shell ${dark ? "dark" : "light"}`}
      style={
        {
          "--left-width": `${leftWidth}px`,
          "--right-width": `${rightWidth}px`,
        } as CSSProperties
      }
    >
      <header
        className={`app-title ${isTauri() && navigator.platform.includes("Mac") ? "native-mac" : ""}`}
        data-tauri-drag-region
      >
        <b className="appmark">锻</b>
        <strong>百工 · 锻</strong>
        <div className="menus" ref={fileMenu}>
          {["文件", "编辑", "视图", "帮助"].map((name) => (
            <div key={name}>
              <button
                aria-expanded={menu === name}
                onClick={() => setMenu(menu === name ? "" : name)}
              >
                {name}
              </button>
              {menu === name && (
                <div className="popup">
                  {name === "文件" ? (
                    <>
                      <button
                        disabled={importDisabled}
                        onClick={cmd(() => void addSources())}
                      >
                        添加素材…
                      </button>
                      <button disabled={running} onClick={cmd(addGroup)}>
                        新建分组
                      </button>
                    </>
                  ) : name === "编辑" ? (
                    <>
                      <button
                        disabled={!entry || busy}
                        onClick={cmd(remove)}
                      >
                        移除选中素材
                      </button>
                      <button disabled={!completed || busy} onClick={cmd(clearDone)}>
                        移除全部已完成任务
                      </button>
                      <button onClick={cmd(() => selectGroup(active.id))}>
                        分组设置
                      </button>
                    </>
                  ) : name === "视图" ? (
                    <>
                      <button onClick={cmd(() => setDetails(!details))}>
                        {details ? "隐藏" : "显示"}详情面板
                      </button>
                      <button onClick={cmd(() => setDark(!dark))}>
                        {dark ? <Sun size={13} /> : <Moon size={13} />}切换外观
                      </button>
                    </>
                  ) : (
                    <button
                      onClick={cmd(() =>
                        setNotice(
                          "支持 MP4、MOV、M4A 和 PCM WAV。添加素材后选择分组预设，开始队列即可导出。",
                        ),
                      )}
                    >
                      支持的格式与使用说明
                    </button>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      </header>
      <nav className="tabs" aria-label="工作区">
        <button
          className={page === "queue" ? "active" : ""}
          onClick={() => setPage("queue")}
        >
          转码队列
        </button>
        <button
          className={page === "presets" ? "active" : ""}
          onClick={() => setPage("presets")}
        >
          预设库
        </button>
        <div className="push" />
        <button
          className="primary"
          disabled={importDisabled}
          onClick={() => void addSources()}
        >
          添加素材
        </button>
      </nav>
      <div className="document-bar">
        <File size={13} /> 媒体转码
      </div>
      {notice && (
        <div className="notice" role="status">
          {notice}
          <button aria-label="关闭提示" onClick={() => setNotice("")}>
            <X size={14} />
          </button>
        </div>
      )}
      {page === "queue" ? (
        <main
          className={`work queue-work ${details ? "" : "without-inspector"}`}
        >
          <div className="queue-stack">
            <section className="panel queue-panel">
              <PanelTitle title="队列" aside={`${groups.length} 个分组`}>
                {!details && (
                  <button onClick={() => setDetails(true)}>素材信息</button>
                )}
              </PanelTitle>
              <div className="toolbar">
                <button
                  disabled={importDisabled}
                  onClick={() => void addSources()}
                >
                  <Plus size={14} />
                  添加素材
                </button>
                <button disabled={running} onClick={addGroup}>
                  新建分组
                </button>
                <div className="push" />
                {retries > 0 && (
                  <button disabled={importDisabled} onClick={() => void start("retry")}>
                    <RotateCcw size={13} />
                    重试失败及停止项（{retries}）
                  </button>
                )}
                <button
                  className="tint"
                  disabled={!ready || importDisabled}
                  onClick={() => void start()}
                >
                  <Play size={13} />
                  开始队列
                </button>
              </div>
              <div className="queue-scroll">
                <div className="qgrid labels">
                  <span>素材 / 输出</span>
                  <span>格式</span>
                  <span>输出预设</span>
                  <span>输出位置</span>
                  <span>状态</span>
                </div>
                {groups.map((g) => (
                  <section key={g.id} aria-label={g.name}>
                    <div
                      className={`group-head ${active.id === g.id ? "current" : ""}`}
                    >
                      <button
                        title={
                          collapsed.includes(g.id) ? "展开分组" : "折叠分组"
                        }
                        onClick={() => toggleCollapse(g.id)}
                      >
                        {collapsed.includes(g.id) ? (
                          <ChevronRight size={12} />
                        ) : (
                          <ChevronDown size={12} />
                        )}
                      </button>
                      <button onClick={() => selectGroup(g.id)}>
                        <Folder size={15} />
                        {g.name}
                      </button>
                      <span>{g.entries.length} 个素材</span>
                      <div className="push" />
                      <button
                        className="minor"
                        onClick={() => selectGroup(g.id)}
                      >
                        分组设置
                      </button>
                    </div>
                    {g.dialogError && (
                      <div role="alert" className="warning">
                        {g.dialogError}
                      </div>
                    )}
                    {!collapsed.includes(g.id) && (
                      <>
                        {g.entries.length === 0 && (
                          <div className="empty-row">
                            {g.loading ? "正在读取素材…" : "此组暂无素材"}
                            <button
                              disabled={importDisabled}
                              onClick={() => void addSources(g)}
                            >
                              添加到此组
                            </button>
                          </div>
                        )}
                        {g.entries.map((e) => {
                          const problem = issueFor(e, presets[g.preset]);
                          return (
                            <button
                              className={`qgrid source-row ${focus?.group === g.id && focus?.path === e.path ? "selected" : ""}`}
                              key={e.path}
                              onClick={() => {
                                setFocus({ group: g.id, path: e.path });
                                setActiveId(g.id);
                                setDetails(true);
                              }}
                            >
                              <span className="source-name">
                                <Thumb entry={e} />
                                <span>
                                  <b>{filename(e)}</b>
                                  <small>
                                    {e.info?.tracks[0]
                                      ? trackSummary(e.info.tracks[0])
                                      : "无法读取"}
                                  </small>
                                </span>
                              </span>
                              <span>{presets[g.preset].format}</span>
                              <span>{presets[g.preset].name}</span>
                              <span title={g.outputDir}>
                                {g.outputDir || "源文件目录"}
                              </span>
                              <span
                                title={problem || e.result}
                                className={
                                  problem || e.state === "failed"
                                    ? "warning"
                                    : e.state === "done" ||
                                        e.state === "running"
                                      ? "accent"
                                      : ""
                                }
                              >
                                {problem ? (
                                  <>
                                    <TriangleAlert size={12} />
                                    预检失败
                                  </>
                                ) : e.state ? (
                                  <>
                                    {e.state === "done" ? (
                                      <Check size={13} />
                                    ) : null}
                                    {stateLabels[e.state]}
                                  </>
                                ) : (
                                  "等待"
                                )}
                              </span>
                            </button>
                          );
                        })}
                      </>
                    )}
                  </section>
                ))}
              </div>
              <footer>
                {count} 个素材 <span className="push" />
                {groups.filter((g) => g.loading).length
                  ? "正在读取…"
                  : `${groups.reduce((n, g) => n + g.entries.filter((e) => e.state === "done").length, 0)} 个已完成`}
              </footer>
            </section>
            <section className="panel activity">
              <PanelTitle title={logTab ? "任务记录" : "编码状态"}>
                {logTab && (
                  <select aria-label="筛选任务记录" value={logFilter} onChange={e => setLogFilter(e.target.value)}>
                    <option value="">全部记录</option>
                    {["已完成", "失败", "已停止"].map(status => (
                      <option key={status}>{status}</option>
                    ))}
                  </select>
                )}
                <button onClick={() => setLogTab(!logTab)}>
                  {logTab ? "编码状态" : "任务记录"}
                </button>
              </PanelTitle>
              {logTab ? (
                <div className="logs">
                  {visibleLogs.length ? (
                    visibleLogs.map((s, i) => <p key={i}>{s}</p>)
                  ) : (
                    <p>{logFilter ? "没有符合条件的记录" : "暂无任务记录"}</p>
                  )}
                </div>
              ) : activity ? (
                <div className="active-job">
                  <Thumb
                    large
                    entry={groups
                      .find((g) => g.id === activity.group)
                      ?.entries.find((e) => e.path === activity.path)}
                  />
                  <div>
                    <h3>{activity.name}</h3>
                    <p>
                      {activity.preset}　/　{activity.directory}
                    </p>
                    <progress value={percent} max={100} />
                    <span className="progress-text">
                      {currentState ? stateLabels[currentState] : "编码进度"}　
                      {percent}%
                    </span>
                  </div>
                </div>
              ) : (
                <div className="idle">
                  <ListVideo size={26} />
                  <span>等待队列开始</span>
                </div>
              )}
              <footer>
                <span>
                  {pausing
                    ? "当前任务结束后暂停"
                    : running
                      ? "正在编码"
                      : "队列空闲"}
                </span>
                <span className="push" />
                <button disabled={!running} onClick={pause}>
                  <Pause size={12} />
                  {pausing ? "继续队列" : "暂停队列"}
                </button>
                <button disabled={!running} onClick={() => void stop()}>
                  <Square size={12} />
                  停止任务
                </button>
              </footer>
            </section>
          </div>
          {details && (
            <>
              <PanelDivider
                side="right"
                width={rightWidth}
                min={280}
                max={520}
                initial={384}
                onResize={setRightWidth}
              />
              <aside className="panel inspector">
                <PanelTitle
                  title={entry ? "素材信息" : "分组设置"}
                  aside={entry ? "源文件" : active.name}
                >
                  <button
                    aria-label="关闭详情"
                    onClick={() => setDetails(false)}
                  >
                    <X size={13} />
                  </button>
                </PanelTitle>
                {entry ? (
                  <div className="ins-content">
                    <Thumb entry={entry} large />
                    <h2>{filename(entry)}</h2>
                    <p className="path">{entry.path}</p>
                    <dl>
                      <dt>容器</dt>
                      <dd>{entry.info?.format.toUpperCase() || "—"}</dd>
                      <dt>持续时间</dt>
                      <dd>{clockTime(entry.info?.durationSeconds)}</dd>
                      {entry.info?.tracks.map((t) => (
                        <div className="dlrow" key={t.index}>
                          <dt>{t.kind}轨</dt>
                          <dd>{trackSummary(t)}</dd>
                        </div>
                      ))}
                    </dl>
                    <h4>解码预检</h4>
                    <p className={currentReason ? "warning" : "accent"}>
                      {currentReason || "所选预设的轨道参数通过预检"}
                    </p>
                    {entry.result && <p className="path">{entry.result}</p>}
                    {canRetry(entry) && (
                      <button
                        disabled={busy || !!currentReason}
                        onClick={() => void start({ group: active.id, path: entry.path })}
                      >
                        <RotateCcw size={13} />
                        重试此任务
                      </button>
                    )}
                    <button
                      disabled={busy}
                      onClick={remove}
                    >
                      <X size={13} />
                      移除素材
                    </button>
                    <button onClick={() => selectGroup(active.id)}>
                      分组设置
                    </button>
                  </div>
                ) : (
                  <div className="ins-content group-form">{groupMenu}</div>
                )}
              </aside>
            </>
          )}
        </main>
      ) : (
        <main
          className={`work preset-work ${details ? "" : "without-inspector"}`}
        >
          <aside className="panel category">
            <PanelTitle title="预设分类" />
            <h4>
              <ChevronDown size={12} />
              <Folder size={15} />
              系统预设
            </h4>
            {["全部", "视频", "音频"].map((f) => (
              <button
                key={f}
                className={filter === f ? "selected" : ""}
                onClick={() => setFilter(f)}
              >
                {f === "音频" ? (
                  <Headphones size={15} />
                ) : f === "视频" ? (
                  <FileVideo size={15} />
                ) : (
                  <Folder size={15} />
                )}{" "}
                {f === "全部" ? "全部预设" : f}
                <span className="push" />
                {
                  presets.filter(
                    (p) => f === "全部" || (p.video ? "视频" : "音频") === f,
                  ).length
                }
              </button>
            ))}
            <h4>当前队列</h4>
            {groups.map((g) => (
              <button
                className={g.id === active.id ? "current-group" : ""}
                key={g.id}
                onClick={() => setActiveId(g.id)}
              >
                <Folder size={14} />
                {g.name}
              </button>
            ))}
          </aside>
          <PanelDivider
            side="left"
            width={leftWidth}
            min={175}
            max={310}
            initial={242}
            onResize={setLeftWidth}
          />
          <section className="panel preset-list">
            <PanelTitle title="预设浏览器" aside="系统预设" />
            <label className="search">
              <Search size={14} />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="搜索名称、编码或容器"
              />
            </label>
            <div className="pgrid labels">
              <span>名称</span>
              <span>容器</span>
              <span>尺寸 / 采样率</span>
            </div>
            {presets.map(
              (p, i) =>
                (filter === "全部" || (p.video ? "视频" : "音频") === filter) &&
                `${p.name} ${p.format} ${p.detail}`
                  .toLowerCase()
                  .includes(query.trim().toLowerCase()) && (
                  <button
                    key={p.id}
                    className={`pgrid preset-row ${i === selected ? "selected" : ""}`}
                    onClick={() => {
                      setSelected(i);
                      setDetails(true);
                    }}
                  >
                    <span>
                      {p.video ? (
                        <FileVideo size={18} />
                      ) : (
                        <Headphones size={18} />
                      )}
                      <span>
                        <b>{p.name}</b>
                        <small>{p.detail}</small>
                      </span>
                    </span>
                    <span>{p.format}</span>
                    <span>{p.size}</span>
                  </button>
                ),
            )}
            <div className="push" />
            <footer>4 个系统预设</footer>
          </section>
          {details && (
            <>
              <PanelDivider
                side="right"
                width={rightWidth}
                min={280}
                max={520}
                initial={384}
                onResize={setRightWidth}
              />
              <aside className="panel preset-detail">
                <PanelTitle title="预设参数">
                  <button
                    aria-label="关闭详情"
                    onClick={() => setDetails(false)}
                  >
                    <X size={13} />
                  </button>
                </PanelTitle>
                <div className="ins-content">
                  <h2>{preset.name}</h2>
                  <p>
                    {preset.video ? "视频" : "音频"} / {preset.format}
                  </p>
                  <div className="format-preview">
                    {preset.video ? (
                      <FileVideo size={40} />
                    ) : (
                      <AudioLines size={40} />
                    )}
                    <ArrowRight size={20} />
                    <strong>{preset.size}</strong>
                  </div>
                  {preset.video && (
                    <>
                      <h4>视频</h4>
                      <dl>
                        <dt>编码器</dt>
                        <dd>H.264</dd>
                        <dt>画面尺寸</dt>
                        <dd>{preset.size}</dd>
                        <dt>缩放</dt>
                        <dd>保持宽高比</dd>
                      </dl>
                    </>
                  )}
                  <h4>音频</h4>
                  <dl>
                    <dt>编码器</dt>
                    <dd>AAC-LC · 128 kb/s</dd>
                    <dt>声道 / 采样率</dt>
                    <dd>立体声 · 48 kHz</dd>
                  </dl>
                  <div className="group-form">
                    <label>
                      应用到分组
                      <select
                        value={active.id}
                        onChange={(e) => setActiveId(Number(e.target.value))}
                      >
                        {groups.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button
                      className="primary"
                      disabled={running}
                      onClick={() => {
                        setGroup(active.id, { preset: selected });
                        setPage("queue");
                        selectGroup(active.id);
                      }}
                    >
                      应用此预设
                    </button>
                  </div>
                </div>
              </aside>
            </>
          )}
        </main>
      )}
      <footer className="status-bar">
        <span className="dot" />
        百工 · 冶<span className="push" />
        {active.name}　/　{presets[active.preset].name}
      </footer>
    </div>
  );
}
