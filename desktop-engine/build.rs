fn main() {
    // The app version comes from package.json: "version" plus "build".
    println!("cargo:rerun-if-changed=../package.json");
    let package = std::fs::read_to_string("../package.json").expect("package.json");
    let field = |name: &str| {
        let rest = &package[package.find(&format!("\"{name}\":")).expect(name) + name.len() + 3..];
        rest.split([',', '\n']).next().unwrap().trim().trim_matches('"').to_string()
    };
    println!("cargo:rustc-env=APP_VERSION={}.{}", field("version"), field("build"));
    #[cfg(windows)]
    {
        let mut res = winresource::WindowsResource::new();
        res.set_icon("assets/cursorh.ico");
        res.compile().expect("could not embed the Windows icon");
    }
}
