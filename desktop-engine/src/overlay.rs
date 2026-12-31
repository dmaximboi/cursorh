//! Breathing halo that follows the Windows pointer. It is a separate click-through
//! window, so the system cursor is never modified.
use std::{mem, ptr, thread, time::{Duration, Instant}};
use windows_sys::Win32::{
    Foundation::{POINT, SIZE},
    Graphics::Gdi::{
        CreateCompatibleDC, CreateDIBSection, SelectObject, AC_SRC_ALPHA, AC_SRC_OVER,
        BITMAPINFO, BITMAPINFOHEADER, BI_RGB, BLENDFUNCTION, DIB_RGB_COLORS,
    },
    UI::WindowsAndMessaging::{
        CreateWindowExW, DispatchMessageW, GetCursorPos, PeekMessageW, SetProcessDPIAware,
        SetWindowPos, ShowWindow, UpdateLayeredWindow, HWND_TOPMOST, MSG, PM_REMOVE, SWP_NOACTIVATE,
        SWP_NOMOVE, SWP_NOSIZE, SW_HIDE, SW_SHOWNOACTIVATE, ULW_ALPHA, WS_EX_LAYERED,
        WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_POPUP,
    },
};

const CANVAS: i32 = 160;

pub fn start() {
    thread::spawn(|| unsafe { run() });
}

unsafe fn run() {
    SetProcessDPIAware();
    let class: Vec<u16> = "STATIC\0".encode_utf16().collect();
    let hwnd = CreateWindowExW(
        WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
        class.as_ptr(), ptr::null(), WS_POPUP, 0, 0, CANVAS, CANVAS,
        ptr::null_mut(), ptr::null_mut(), ptr::null_mut(), ptr::null(),
    );
    if hwnd.is_null() {
        return;
    }
    let dc = CreateCompatibleDC(ptr::null_mut());
    let mut info: BITMAPINFO = mem::zeroed();
    info.bmiHeader.biSize = mem::size_of::<BITMAPINFOHEADER>() as u32;
    info.bmiHeader.biWidth = CANVAS;
    info.bmiHeader.biHeight = -CANVAS;
    info.bmiHeader.biPlanes = 1;
    info.bmiHeader.biBitCount = 32;
    info.bmiHeader.biCompression = BI_RGB;
    let mut bits = ptr::null_mut();
    let bitmap = CreateDIBSection(dc, &info, DIB_RGB_COLORS, &mut bits, ptr::null_mut(), 0);
    if bitmap.is_null() {
        return;
    }
    SelectObject(dc, bitmap);
    let pixels = std::slice::from_raw_parts_mut(bits as *mut u32, (CANVAS * CANVAS) as usize);

    let started = Instant::now();
    let mut shown = false;
    let mut settings = crate::store::read()["cursor"].clone();
    let mut frame = 0u32;
    let mut last = (i32::MIN, i32::MIN);
    loop {
        let mut msg: MSG = mem::zeroed();
        while PeekMessageW(&mut msg, ptr::null_mut(), 0, 0, PM_REMOVE) != 0 {
            DispatchMessageW(&msg);
        }
        if frame % 60 == 0 {
            settings = crate::store::read()["cursor"].clone();
            SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        }
        frame = frame.wrapping_add(1);
        // Only draw while a phone is connected.
        let visible = settings["enabled"].as_bool().unwrap_or(true) && crate::phone_connected();
        if visible != shown {
            ShowWindow(hwnd, if visible { SW_SHOWNOACTIVATE } else { SW_HIDE });
            shown = visible;
        }
        if !visible {
            thread::sleep(Duration::from_millis(200));
            continue;
        }
        let mut at = POINT { x: 0, y: 0 };
        GetCursorPos(&mut at);
        // Follow every move at once; animate the breathing at 30 fps.
        if (at.x, at.y) == last && frame % 4 != 0 {
            thread::sleep(Duration::from_millis(8));
            continue;
        }
        last = (at.x, at.y);
        draw(pixels, &settings, started.elapsed().as_secs_f32());
        let position = POINT { x: at.x - CANVAS / 2, y: at.y - CANVAS / 2 };
        let size = SIZE { cx: CANVAS, cy: CANVAS };
        let origin = POINT { x: 0, y: 0 };
        let blend = BLENDFUNCTION {
            BlendOp: AC_SRC_OVER as u8,
            BlendFlags: 0,
            SourceConstantAlpha: 255,
            AlphaFormat: AC_SRC_ALPHA as u8,
        };
        UpdateLayeredWindow(hwnd, ptr::null_mut(), &position, &size, dc, &origin, 0, &blend, ULW_ALPHA);
        thread::sleep(Duration::from_millis(8));
    }
}

fn draw(pixels: &mut [u32], settings: &serde_json::Value, seconds: f32) {
    let hex = settings["color"].as_str().unwrap_or("#2878f0").trim_start_matches('#');
    let rgb = u32::from_str_radix(hex, 16).unwrap_or(0x2878f0);
    let (r, g, b) = ((rgb >> 16) as f32 / 255.0, ((rgb >> 8) & 255) as f32 / 255.0, (rgb & 255) as f32 / 255.0);
    let size = settings["size"].as_f64().unwrap_or(46.0).clamp(20.0, 120.0) as f32;
    let breath = if settings["breathe"].as_bool().unwrap_or(true) {
        (seconds * 2.4).sin() * 0.5 + 0.5
    } else {
        0.5
    };
    let radius = size * 0.5 * (0.85 + 0.3 * breath);
    let style = settings["style"].as_str().unwrap_or("ring");
    let half = CANVAS as f32 / 2.0;
    for (i, pixel) in pixels.iter_mut().enumerate() {
        let x = (i as i32 % CANVAS) as f32 + 0.5 - half;
        let y = (i as i32 / CANVAS) as f32 + 0.5 - half;
        let d = (x * x + y * y).sqrt();
        let alpha = match style {
            "dot" => (radius * 0.6 - d).clamp(0.0, 1.0) * 0.45,
            "glow" => (1.0 - d / (radius * 1.25)).max(0.0).powf(1.6) * 0.85,
            _ => (2.5 - (d - radius).abs()).clamp(0.0, 1.0) * (0.55 + 0.4 * breath),
        };
        let channel = |c: f32| (c * alpha * 255.0) as u32;
        *pixel = (((alpha * 255.0) as u32) << 24) | (channel(r) << 16) | (channel(g) << 8) | channel(b);
    }
}
