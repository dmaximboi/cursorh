//! What Windows says is playing (the same data as its volume pop-up).
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use windows::{
    Media::{
        Control::{
            GlobalSystemMediaTransportControlsSessionManager as Manager,
            GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
        },
        MediaPlaybackType,
    },
    Storage::Streams::DataReader,
};

pub fn start() {
    std::thread::spawn(|| {
        let mut manager = None;
        loop {
            std::thread::sleep(std::time::Duration::from_millis(1000));
            if !crate::phone_connected() {
                continue;
            }
            if manager.is_none() {
                manager = Manager::RequestAsync().and_then(|op| op.get()).ok();
            }
            if let Some(manager) = &manager {
                crate::set_media(current(manager).unwrap_or(Value::Null));
            }
        }
    });
}

fn current(manager: &Manager) -> windows::core::Result<Value> {
    let session = manager.GetCurrentSession()?;
    let info = session.GetPlaybackInfo()?;
    let playing = info.PlaybackStatus()? == Status::Playing;
    let video = info
        .PlaybackType()
        .and_then(|t| t.Value())
        .is_ok_and(|t| t == MediaPlaybackType::Video);
    let props = session.TryGetMediaPropertiesAsync()?.get()?;
    Ok(json!({
        "title": props.Title()?.to_string(),
        "kind": if video { "video" } else { "audio" },
        "playing": playing,
        "muted": false,
        "volume": 0,
        "thumbnailDataUrl": thumbnail(&props).ok().flatten(),
    }))
}

fn thumbnail(
    props: &windows::Media::Control::GlobalSystemMediaTransportControlsSessionMediaProperties,
) -> windows::core::Result<Option<String>> {
    let stream = props.Thumbnail()?.OpenReadAsync()?.get()?;
    let size = stream.Size()? as u32;
    if size == 0 || size > 1_500_000 {
        return Ok(None);
    }
    let kind = stream.ContentType()?.to_string();
    let reader = DataReader::CreateDataReader(&stream)?;
    reader.LoadAsync(size)?.get()?;
    let mut bytes = vec![0u8; size as usize];
    reader.ReadBytes(&mut bytes)?;
    Ok(Some(format!("data:{kind};base64,{}", STANDARD.encode(bytes))))
}
