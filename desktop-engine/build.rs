fn main() {
    #[cfg(windows)]
    {
        let mut res = winresource::WindowsResource::new();
        res.set_icon("assets/cursorh.ico");
        res.compile().expect("could not embed the Windows icon");
    }
}
