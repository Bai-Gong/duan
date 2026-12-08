mod media;
mod queue;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_log::Builder::new().build())
        .manage(queue::QueueControl::default())
        .invoke_handler(tauri::generate_handler![
            media::inspect_media,
            media::thumbnail,
            queue::encode_job,
            queue::stop_job
        ])
        .run(tauri::generate_context!())
        .expect("error while running duan");
}
