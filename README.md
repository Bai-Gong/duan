# 百工·锻 (Duan)

Tauri + React 媒体转码桌面工具，对标 Adobe Media Encoder。

## 转码队列

在「转码队列」添加 MP4、MOV、M4A 或 PCM WAV 素材。锻调用百工·冶检查实际轨道参数；视频首帧可解码时显示为缩略图。点击组名设置输出目录，或到「预设库」将 H.264 1080p、720p、原始尺寸或 AAC 音频预设应用到该组。1080p 和 720p 按比例缩放至目标边界，音轨编码为 48 kHz 双声道 AAC-LC。

点击「开始队列」按组逐一编码。进度来自冶的实际处理时间，暂停会在当前任务结束后生效，停止会取消当前编码并保留余下任务。选中失败或停止的素材，可在详情面板点击「重试此任务」，用当前分组设置单独编码。工具栏的「重试失败及停止项」按组重试通过当前预设检查的任务，跳过新素材。通过「编辑 → 移除全部已完成任务」可清理所有分组中的已完成行，保留输出文件和任务记录。已完成的行及「任务记录」显示输出路径。未设置目录时保存在素材所在目录，输出名带预设后缀；已有同名文件时报告失败。队列与分组仅保留在本次会话。

## 开发与检查

```bash
npm ci
npm run tauri dev
npm run build
cargo check --manifest-path src-tauri/Cargo.toml --locked
```

`npm run dev` 用于浏览器界面检查；产品以 Tauri 桌面窗口为准。运行 `cargo test --manifest-path src-tauri/Cargo.toml --locked` 检查素材预检与预设尺寸。安装 FFmpeg 的开发机可加 `-- --include-ignored` 生成样片，核对 MP4、M4A、WAV 元数据，并独立解码实际导出的 H.264 与 AAC 文件。Windows 安装包：`npm run package:windows`。

整体规划与接入边界见 [开发计划](docs/开发计划.md)。旧产品研究见 [产品分析](docs/产品分析.md)，其中能力清单不代表当前可用功能。

## 共用毛玻璃主题

公共样式与主题运行逻辑统一来自 `@baigong/fang/glass`、`@baigong/fang/glass.css`（坊 0.1.1）。本仓库只保留布局、既有变量名映射、主题偏好及 Tauri 适配；原生窗口配置仍在 `src-tauri/tauri.macos.conf.json`。

`vendor/baigong-fang-0.1.1.tgz` 是坊 `npm pack` 的固定产物，package-lock 校验内容；可独立检出后执行 `npm ci`，不需要邻近坊源码或跨仓库凭据。公共效果修改应先在坊完成、验证并升级包版本，再同步纸和锻的同一份构建包，不能直接修改 vendor 中的实现。

本轮验证：坊 73 项测试通过，包出口检查通过；两应用 npm ci、前端构建与 macOS Tauri 调试打包通过，实际窗口检查浅色/深色与原生半透明；锻的按需详情与拖拽调宽保持正常。Windows 原生窗口本轮未实机复核。
