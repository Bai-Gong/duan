use serde::{Deserialize, Serialize};
use std::{
    cell::Cell,
    fs::File,
    io::BufReader,
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};
use tauri::{State, ipc::Channel};
use ye::{
    codec::{CodecRegistry, MediaType},
    container::ContainerRegistry,
    convert::{AudioEncodeSettings, AudioOutput, ConvertOptions, VideoChain, VideoEncodeSettings},
    output::OutputTransaction,
};

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Preset {
    Hd1080,
    Hd720,
    Original,
    Audio,
}

impl Preset {
    fn filename(self, source: &Path, directory: &Path) -> Result<PathBuf, String> {
        let mut name = source.file_stem().ok_or("素材缺少文件名")?.to_os_string();
        name.push(match self {
            Self::Hd1080 => "-1080p.mp4",
            Self::Hd720 => "-720p.mp4",
            Self::Original => "-h264.mp4",
            Self::Audio => "-aac.m4a",
        });
        Ok(directory.join(name))
    }
    fn frame_size(self, width: u32, height: u32) -> Option<(u32, u32)> {
        let (max_w, max_h) = match self {
            Self::Hd1080 => (1920, 1080),
            Self::Hd720 => (1280, 720),
            _ => return None,
        };
        let scale = f64::min(
            f64::from(max_w) / f64::from(width),
            f64::from(max_h) / f64::from(height),
        );
        let even = |value: u32| ((f64::from(value) * scale / 2.0).round() as u32).max(1) * 2;
        Some((even(width).min(max_w), even(height).min(max_h)))
    }
}

#[derive(Default)]
pub struct QueueControl(Mutex<Option<(u32, Arc<AtomicBool>)>>);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    processed_us: i64,
    total_us: i64,
}

fn convert(
    source: &Path,
    directory: &Path,
    preset: Preset,
    cancel: &AtomicBool,
    progress: &dyn Fn(i64, i64),
) -> Result<PathBuf, String> {
    let open = || {
        File::open(source)
            .map(BufReader::new)
            .map_err(|e| e.to_string())
    };
    let header = ye::media::inspect(Box::new(open()?)).map_err(|e| e.to_string())?;
    let mut containers = ContainerRegistry::new();
    ye::container::register_enabled(&mut containers);
    let mut codecs = CodecRegistry::new();
    ye::register_decoders(&mut codecs);
    ye::codec_h264::register_h264_encoder(&mut codecs);
    ye::codec_aac::register_aac_encoder(&mut codecs);
    let video = if matches!(preset, Preset::Audio) {
        None
    } else {
        let params = header
            .streams
            .iter()
            .find(|s| s.media_type == MediaType::Video)
            .and_then(|s| s.codec.video.as_ref())
            .ok_or("视频预设需要有效视频轨，纯音频素材请选择 AAC 预设")?;
        if params.width == 0 || params.height == 0 {
            return Err("无法读取视频尺寸".into());
        }
        Some(VideoEncodeSettings {
            chain: VideoChain {
                format: None,
                size: preset.frame_size(params.width, params.height),
            },
            ..Default::default()
        })
    };
    let audio = AudioEncodeSettings::Aac {
        bitrate_bps: 128_000,
    };
    let options = ConvertOptions {
        audio_output: Some(AudioOutput {
            sample_rate: 48_000,
            channels: 2,
        }),
        ..Default::default()
    };
    if let Some(error) =
        ye::convert::check_convert(&header, &codecs, video.as_ref(), &audio, &options).first()
    {
        return Err(error.to_string());
    }
    let directory = if directory.as_os_str().is_empty() {
        source.parent().ok_or("无法确定源文件目录")?
    } else {
        directory
    };
    let output = preset.filename(source, directory)?;
    // The transaction refuses existing targets and removes incomplete files on failure/cancel.
    let tx = OutputTransaction::new(&output).map_err(|e| format!("{}：{e}", output.display()))?;
    ye::convert::convert_with_options(
        &containers,
        &codecs,
        Box::new(open()?),
        "mp4",
        Box::new(tx.writer().map_err(|e| e.to_string())?),
        video.as_ref(),
        &audio,
        &options,
        ye::convert::filter_ops(),
        progress,
        cancel,
    )
    .map_err(|e| e.to_string())?;
    if cancel.load(Ordering::Relaxed) {
        return Err("任务已停止".into());
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(output)
}

#[tauri::command]
pub async fn encode_job(
    job_id: u32,
    source: PathBuf,
    directory: PathBuf,
    preset: Preset,
    events: Channel<Progress>,
    state: State<'_, QueueControl>,
) -> Result<PathBuf, String> {
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut active = state.0.lock().map_err(|_| "无法取得编码队列")?;
        if active.is_some() {
            return Err("已有任务正在编码".into());
        }
        *active = Some((job_id, cancel.clone()));
    }
    let result = tauri::async_runtime::spawn_blocking(move || {
        let last = Cell::new(None::<Instant>);
        convert(
            &source,
            &directory,
            preset,
            &cancel,
            &|processed_us, total_us| {
                let now = Instant::now();
                if last
                    .get()
                    .is_none_or(|t| now.duration_since(t) >= Duration::from_millis(120))
                {
                    last.set(Some(now));
                    if events
                        .send(Progress {
                            processed_us,
                            total_us,
                        })
                        .is_err()
                    {
                        cancel.store(true, Ordering::Relaxed);
                    }
                }
            },
        )
    })
    .await
    .map_err(|e| e.to_string());
    *state.0.lock().map_err(|_| "无法释放编码队列")? = None;
    result?
}

#[tauri::command]
pub fn stop_job(job_id: u32, state: State<'_, QueueControl>) -> Result<(), String> {
    if let Some((id, cancel)) = &*state.0.lock().map_err(|_| "无法取得编码队列")?
        && *id == job_id
    {
        cancel.store(true, Ordering::Relaxed);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn scales_portrait_and_wide_frames_without_stretching() {
        assert_eq!(Preset::Hd1080.frame_size(1080, 1920), Some((608, 1080)));
        assert_eq!(Preset::Hd720.frame_size(1920, 1080), Some((1280, 720)));
        assert_eq!(Preset::Original.frame_size(96, 64), None);
    }
    #[test]
    #[ignore = "需要 FFmpeg 生成与独立解码参考素材"]
    fn exported_jobs_are_decodable_and_preserve_existing_outputs() {
        use std::{fs, process::Command};
        let root = std::env::temp_dir().join(format!("duan-export-{}", std::process::id()));
        fs::create_dir(&root).unwrap();
        let ff = |args: &[&str]| {
            let result = Command::new("ffmpeg")
                .current_dir(&root)
                .args(["-nostdin", "-y", "-v", "error"])
                .args(args)
                .output()
                .unwrap();
            assert!(
                result.status.success(),
                "{}",
                String::from_utf8_lossy(&result.stderr)
            );
            result.stdout
        };
        ff(&[
            "-f",
            "lavfi",
            "-i",
            "sine=sample_rate=44100:duration=0.25",
            "in.wav",
        ]);
        ff(&[
            "-f",
            "lavfi",
            "-i",
            "color=size=96x64:rate=10:duration=0.2",
            "-c:v",
            "libx264",
            "-bf",
            "0",
            "in.mp4",
        ]);
        let cancel = AtomicBool::new(false);
        let dir = &root;
        convert(
            &root.join("in.wav"),
            dir,
            Preset::Audio,
            &cancel,
            &|_, _| {},
        )
        .unwrap();
        let pcm = ff(&["-i", "in-aac.m4a", "-f", "f32le", "-"]);
        assert_eq!(pcm.len(), 12000 * 2 * 4);
        convert(
            &root.join("in.mp4"),
            dir,
            Preset::Original,
            &cancel,
            &|_, _| {},
        )
        .unwrap();
        assert_eq!(
            ff(&[
                "-i",
                "in-h264.mp4",
                "-f",
                "rawvideo",
                "-pix_fmt",
                "rgb24",
                "-"
            ])
            .len(),
            96 * 64 * 3 * 2
        );
        let path = root.join("in-aac.m4a");
        let before = fs::read(&path).unwrap();
        assert!(
            convert(
                &root.join("in.wav"),
                dir,
                Preset::Audio,
                &cancel,
                &|_, _| {}
            )
            .is_err()
        );
        assert_eq!(before, fs::read(&path).unwrap());
        fs::remove_file(&path).unwrap();
        assert!(
            convert(
                &root.join("in.wav"),
                dir,
                Preset::Audio,
                &cancel,
                &|_, _| cancel.store(true, Ordering::Relaxed)
            )
            .is_err()
        );
        assert!(!path.exists());
        fs::remove_dir_all(&root).unwrap();
    }
}
