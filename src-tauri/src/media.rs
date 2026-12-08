use serde::Serialize;
use std::{fs::File, io::BufReader, path::Path};
use ye::codec::{CodecRegistry, MediaType};

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SourceInfo {
    name: String,
    format: String,
    duration_seconds: Option<f64>,
    tracks: Vec<TrackInfo>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
struct TrackInfo {
    index: u32,
    kind: &'static str,
    codec: String,
    width: Option<u32>,
    height: Option<u32>,
    sample_rate: Option<u32>,
    channels: Option<u32>,
    decoder_issue: Option<String>,
}

fn inspect(path: &Path) -> Result<SourceInfo, String> {
    let file = File::open(path).map_err(|error| error.to_string())?;
    let header = ye::media::inspect(Box::new(BufReader::new(file))).map_err(|e| e.to_string())?;
    let mut registry = CodecRegistry::new();
    ye::register_decoders(&mut registry);
    let tracks = header
        .streams
        .iter()
        .map(|s| {
            let video = s.codec.video.as_ref();
            let audio = s.codec.audio.as_ref();
            TrackInfo {
                index: s.index,
                kind: match s.media_type {
                    MediaType::Video => "视频",
                    MediaType::Audio => "音频",
                    MediaType::Subtitle => "字幕",
                },
                codec: format!("{:?}", s.codec.codec).to_ascii_uppercase(),
                width: video.map(|v| v.width),
                height: video.map(|v| v.height),
                sample_rate: audio.map(|a| a.sample_rate),
                channels: audio
                    .and_then(|a| a.channel_layout.as_ref())
                    .map(|layout| layout.channels()),
                // Checks the header/codec configuration without decoding the file.
                decoder_issue: registry
                    .create_decoder(&s.codec)
                    .err()
                    .map(|e| e.to_string()),
            }
        })
        .collect();
    Ok(SourceInfo {
        name: path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned(),
        format: header.format_name,
        duration_seconds: header.duration.map(|d| d.to_seconds()),
        tracks,
    })
}

#[tauri::command]
pub async fn inspect_media(path: String) -> Result<SourceInfo, String> {
    tauri::async_runtime::spawn_blocking(move || inspect(Path::new(&path)))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn thumbnail(path: String) -> Result<tauri::ipc::Response, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let source = File::open(path).map_err(|e| e.to_string())?;
        let frame = ye::frame_grab::decode_frame_rgba(Box::new(BufReader::new(source)), 0)
            .map_err(|e| e.to_string())?;
        let scale = (480.0 / f64::from(frame.width))
            .min(270.0 / f64::from(frame.height))
            .min(1.0);
        let width = (f64::from(frame.width) * scale).round().max(1.0) as u32;
        let height = (f64::from(frame.height) * scale).round().max(1.0) as u32;
        let rgba = ye::filter::scale_rgba(
            &frame.rgba,
            frame.width as usize,
            frame.height as usize,
            width as usize,
            height as usize,
        )
        .map_err(|e| e.to_string())?;
        ye::png::encode_rgba(width, height, &rgba)
            .map(tauri::ipc::Response::new)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{env, fs, process::Command};

    #[test]
    fn rejects_non_media_even_when_named_mp4() {
        let path = env::temp_dir().join(format!("duan-invalid-{}.mp4", std::process::id()));
        fs::write(&path, b"not an MP4 container").unwrap();
        assert!(inspect(&path).is_err());
        fs::remove_file(path).unwrap();
    }

    #[test]
    #[ignore = "requires FFmpeg to generate reference files"]
    fn inspect_generated_media() {
        let dir = env::temp_dir().join(format!("duan-inspect-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let fixtures: &[(&str, &[&str])] = &[
            (
                "素材.mp4",
                &[
                    "-f",
                    "lavfi",
                    "-i",
                    "color=size=96x64:rate=10:duration=1",
                    "-c:v",
                    "libx264",
                    "-bf",
                    "0",
                ],
            ),
            (
                "声音.m4a",
                &[
                    "-f",
                    "lavfi",
                    "-i",
                    "sine=sample_rate=48000:duration=1",
                    "-ac",
                    "2",
                    "-c:a",
                    "aac",
                ],
            ),
            (
                "声音.wav",
                &[
                    "-f",
                    "lavfi",
                    "-i",
                    "sine=sample_rate=44100:duration=1",
                    "-ac",
                    "1",
                    "-c:a",
                    "pcm_s16le",
                ],
            ),
        ];
        for (name, args) in fixtures {
            let result = Command::new("ffmpeg")
                .args(["-nostdin", "-y", "-v", "error"])
                .args(*args)
                .arg(dir.join(name))
                .output()
                .unwrap();
            assert!(
                result.status.success(),
                "{}",
                String::from_utf8_lossy(&result.stderr)
            );
            let source = inspect(&dir.join(name)).unwrap();
            assert_eq!(&source.name, name);
            assert!((source.duration_seconds.unwrap() - 1.0).abs() < 0.05);
            assert_eq!(source.tracks.len(), 1);
            let track = &source.tracks[0];
            assert!(track.decoder_issue.is_none(), "{track:?}");
            match *name {
                "素材.mp4" => assert_eq!(
                    (track.codec.as_str(), track.width, track.height),
                    ("H264", Some(96), Some(64))
                ),
                "声音.m4a" => assert_eq!(
                    (track.codec.as_str(), track.sample_rate, track.channels),
                    ("AAC", Some(48000), Some(2))
                ),
                _ => assert_eq!(
                    (track.codec.as_str(), track.sample_rate, track.channels),
                    ("PCM", Some(44100), Some(1))
                ),
            }
        }
        fs::remove_dir_all(dir).unwrap();
    }
}
