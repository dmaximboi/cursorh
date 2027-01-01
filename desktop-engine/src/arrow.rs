//! Five arrow designs that replace the Windows pointer while CURSORH is open.
use std::{mem, ptr, thread, time::Duration};
use windows_sys::Win32::{
    Graphics::Gdi::{
        CreateBitmap, CreateDIBSection, DeleteObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS,
    },
    UI::WindowsAndMessaging::{
        CreateIconIndirect, SetSystemCursor, SystemParametersInfoW, ICONINFO, OCR_NORMAL, SPI_SETCURSORS,
    },
};

// Outlines on a 32-unit grid. The tip is the click point.
const CLASSIC: &[(f32, f32)] = &[(2., 2.), (2., 25.), (8., 19.5), (12., 29.), (16.5, 27.), (12.5, 18.), (21., 18.)];
const DART: &[(f32, f32)] = &[(2., 2.), (28., 13.), (16., 16.), (13., 28.)];

type Rgb = (f32, f32, f32);
const WHITE: Rgb = (1., 1., 1.);
const BLACK: Rgb = (0.07, 0.07, 0.08);

/// Put the person's own Windows arrow back.
pub fn restore() {
    unsafe {
        SystemParametersInfoW(SPI_SETCURSORS, 0, ptr::null_mut(), 0);
    }
}

pub fn start() {
    // A copy that was force-closed may have left its arrow behind.
    restore();
    thread::spawn(|| {
        let mut applied = (String::new(), String::new(), 0i32);
        loop {
            let s = crate::store::read()["cursor"].clone();
            let wanted = (
                s["arrow"].as_str().unwrap_or("system").to_string(),
                s["color"].as_str().unwrap_or("#2878f0").to_string(),
                s["arrowSize"].as_f64().unwrap_or(32.0).clamp(24.0, 96.0) as i32,
            );
            if wanted != applied {
                if wanted.0 == "system" {
                    restore();
                } else {
                    unsafe { apply(&wanted.0, &wanted.1, wanted.2) };
                }
                applied = wanted;
            }
            thread::sleep(Duration::from_millis(500));
        }
    });
}

/// Signed distance to the outline: negative inside.
fn distance(points: &[(f32, f32)], x: f32, y: f32) -> f32 {
    let mut best = f32::MAX;
    let mut inside = false;
    for i in 0..points.len() {
        let (ax, ay) = points[i];
        let (bx, by) = points[(i + 1) % points.len()];
        let (dx, dy) = (bx - ax, by - ay);
        let t = (((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)).clamp(0.0, 1.0);
        best = best.min(((x - ax - t * dx).powi(2) + (y - ay - t * dy).powi(2)).sqrt());
        if (ay > y) != (by > y) && x < ax + (y - ay) / (by - ay) * dx {
            inside = !inside;
        }
    }
    if inside { -best } else { best }
}

unsafe fn apply(style: &str, color: &str, size: i32) {
    let value = u32::from_str_radix(color.trim_start_matches('#'), 16).unwrap_or(0x2878f0);
    let tint: Rgb = (
        (value >> 16 & 255) as f32 / 255.,
        (value >> 8 & 255) as f32 / 255.,
        (value & 255) as f32 / 255.,
    );
    // shape, fill (None is see-through), edge colour, edge width, rounding
    let (shape, fill, edge, width, round) = match style {
        "solid" => (CLASSIC, Some(tint), WHITE, 2.0, 0.0),
        "dart" => (DART, Some(tint), WHITE, 1.6, 0.0),
        "soft" => (DART, Some(BLACK), tint, 2.4, 1.5),
        "outline" => (CLASSIC, None, tint, 2.8, 0.4),
        _ => (CLASSIC, Some(WHITE), BLACK, 1.6, 0.0),
    };

    let mut info: BITMAPINFO = mem::zeroed();
    info.bmiHeader.biSize = mem::size_of::<BITMAPINFOHEADER>() as u32;
    info.bmiHeader.biWidth = size;
    info.bmiHeader.biHeight = -size;
    info.bmiHeader.biPlanes = 1;
    info.bmiHeader.biBitCount = 32;
    info.bmiHeader.biCompression = BI_RGB;
    let mut bits = ptr::null_mut();
    let picture = CreateDIBSection(ptr::null_mut(), &info, DIB_RGB_COLORS, &mut bits, ptr::null_mut(), 0);
    if picture.is_null() {
        return;
    }
    let pixels = std::slice::from_raw_parts_mut(bits as *mut u32, (size * size) as usize);
    let scale = size as f32 / 32.0;
    for (i, pixel) in pixels.iter_mut().enumerate() {
        let x = ((i as i32 % size) as f32 + 0.5) / scale;
        let y = ((i as i32 / size) as f32 + 0.5) / scale;
        let d = distance(shape, x, y) - round;
        let cover = (0.5 - d * scale).clamp(0.0, 1.0);
        let inner = (0.5 - (d + width) * scale).clamp(0.0, 1.0);
        let mut alpha = cover - inner;
        let mut rgb = (edge.0 * alpha, edge.1 * alpha, edge.2 * alpha);
        if let Some(f) = fill {
            alpha += inner;
            rgb = (rgb.0 + f.0 * inner, rgb.1 + f.1 * inner, rgb.2 + f.2 * inner);
        }
        let byte = |v: f32| (v.clamp(0.0, 1.0) * 255.0) as u32;
        // Cursor bitmaps want colour that is not multiplied by alpha.
        let plain = |v: f32| byte(if alpha > 0.0 { v / alpha } else { 0.0 });
        *pixel = byte(alpha) << 24 | plain(rgb.0) << 16 | plain(rgb.1) << 8 | plain(rgb.2);
    }

    let stride = ((size + 15) / 16 * 2) as usize;
    let empty = vec![0u8; stride * size as usize];
    let mask = CreateBitmap(size, size, 1, 1, empty.as_ptr() as *const _);
    let icon = ICONINFO {
        fIcon: 0,
        xHotspot: (2.0 * scale) as u32,
        yHotspot: (2.0 * scale) as u32,
        hbmMask: mask,
        hbmColor: picture,
    };
    let cursor = CreateIconIndirect(&icon);
    if !cursor.is_null() {
        // Windows takes ownership of the cursor.
        SetSystemCursor(cursor, OCR_NORMAL);
    }
    DeleteObject(picture as _);
    DeleteObject(mask as _);
}
