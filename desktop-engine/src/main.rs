use axum::{extract::{ws::{Message,WebSocket,WebSocketUpgrade},State},http::{StatusCode,HeaderMap,Method,header,HeaderValue},response::IntoResponse,routing::{delete,get,post},Json,Router};
use enigo::{Axis,Button,Coordinate,Direction,Enigo,Key,Keyboard,Mouse,Settings};
use qrcode::{render::unicode,QrCode};
use rand::{Rng,RngCore};
use serde_json::{json,Value};
use sha2::{Digest,Sha256};
use std::{collections::HashMap,net::SocketAddr,sync::{Arc,Mutex as StdMutex}};
use tokio::sync::Mutex;
use tower_http::cors::CorsLayer;

const PORT:u16=47832;
const PROTOCOL:&str="1.0.0";
#[derive(Clone)] struct Device{token_hash:String}
struct Session{pin_hash:String,pin_expires:u64,attempts:u8,host_name:String,host_os:String,expires:u64,consumed:bool,devices:HashMap<String,Device>}
struct AppState{sessions:Mutex<HashMap<String,Session>>,input:StdMutex<Enigo>,host_info:Value}
fn now()->u64{std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as u64}
fn random_hex(n:usize)->String{let mut b=vec![0u8;n];rand::thread_rng().fill_bytes(&mut b);hex::encode(b)}
fn hash(s:&str)->String{hex::encode(Sha256::digest(s.as_bytes()))}
fn secure_eq(a:&str,b:&str)->bool{let aa=a.as_bytes();let bb=b.as_bytes();if aa.len()!=bb.len(){return false;}let mut x=0u8;for i in 0..aa.len(){x|=aa[i]^bb[i];}x==0}
fn host_info()->Value{let name=hostname::get().unwrap_or_default().to_string_lossy().to_string();let os=std::env::consts::OS.to_string();let ip=local_ip_address::local_ip().map(|x|x.to_string()).unwrap_or_else(|_|"127.0.0.1".into());json!({"hostname":name,"platform":os,"release":"native","arch":std::env::consts::ARCH,"localIps":[ip],"protocolVersion":PROTOCOL,"port":PORT})}
fn api_error(status:StatusCode,msg:&str)->(StatusCode,Json<Value>){(status,Json(json!({"error":msg})))}
async fn create_pair(State(st):State<Arc<AppState>>)->impl IntoResponse{
 let sid=random_hex(12);let pin=format!("{:06}",rand::thread_rng().gen_range(0..1_000_000u32));let nonce=random_hex(16);
 let host=st.host_info["hostname"].as_str().unwrap_or("CURSORH Desktop").to_string();let os=st.host_info["platform"].as_str().unwrap_or("desktop").to_string();
 let ip=st.host_info["localIps"][0].as_str().unwrap_or("127.0.0.1");let base=format!("http://{}:{}",ip,PORT);let expires=now()+300_000;
 st.sessions.lock().await.insert(sid.clone(),Session{pin_hash:hash(&pin),pin_expires:expires,attempts:0,host_name:host.clone(),host_os:os,expires:now()+86_400_000,consumed:false,devices:HashMap::new()});
 let payload=json!({"v":PROTOCOL,"s":sid,"p":pin,"n":nonce,"h":host,"u":base}).to_string();
 if let Ok(qr)=QrCode::new(payload.as_bytes()){println!("{}",qr.render::<unicode::Dense1x2>().build());}
 println!("\nCURSORH Desktop Engine is ready.\nPairing code: {} (expires in five minutes)\nLocal endpoint: {}\nKeep this window open while connected.\n",pin,base);
 (StatusCode::CREATED,Json(json!({"sessionId":sid,"pin":pin,"expiresAt":expires,"hostInfo":st.host_info,"qrPayload":payload})))
}
async fn verify_pair(State(st):State<Arc<AppState>>,Json(body):Json<Value>)->Result<impl IntoResponse,(StatusCode,Json<Value>)>{
 let pin=body["pin"].as_str().unwrap_or("").trim();let requested_sid=body["sessionId"].as_str().unwrap_or("").trim();
 if pin.len()!=6||!pin.bytes().all(|b|b.is_ascii_digit()){return Err(api_error(StatusCode::BAD_REQUEST,"Enter a valid 6-digit pairing PIN."));}
 let candidate=hash(pin);let mut sessions=st.sessions.lock().await;
 let sid=if requested_sid.is_empty(){sessions.iter().find(|(_,s)|now()<=s.pin_expires&&!s.consumed&&secure_eq(&s.pin_hash,&candidate)).map(|(id,_)|id.clone()).ok_or_else(||api_error(StatusCode::NOT_FOUND,"Pairing code not found or expired. Restart the desktop engine and try its current code."))?}else{requested_sid.to_string()};
 let s=sessions.get_mut(&sid).ok_or_else(||api_error(StatusCode::NOT_FOUND,"Pairing session not found or expired."))?;
 if now()>s.pin_expires||s.consumed{return Err(api_error(StatusCode::GONE,"Pairing code expired. Restart the desktop engine."));}
 if s.attempts>=5{return Err(api_error(StatusCode::TOO_MANY_REQUESTS,"Pairing locked. Restart the desktop engine."));}
 if !secure_eq(&s.pin_hash,&candidate){s.attempts+=1;return Err(api_error(StatusCode::FORBIDDEN,"Incorrect pairing code."));}
 s.consumed=true;let did=random_hex(8);let token=random_hex(32);s.devices.insert(did.clone(),Device{token_hash:hash(&token)});
 Ok((StatusCode::CREATED,Json(json!({"sessionId":sid,"deviceId":did,"deviceToken":token,"expiresAt":s.expires,"hostInfo":st.host_info}))))
}
async fn discover(State(st):State<Arc<AppState>>)->Json<Value>{let sessions=st.sessions.lock().await;let hosts:Vec<Value>=sessions.iter().filter(|(_,s)|!s.consumed&&now()<s.pin_expires).map(|(id,s)|json!({"sessionId":id,"hostName":s.host_name,"hostOs":s.host_os,"online":true})).collect();Json(json!({"hosts":hosts}))}
async fn revoke_pair(State(st):State<Arc<AppState>>,headers:HeaderMap,Json(body):Json<Value>)->Result<impl IntoResponse,(StatusCode,Json<Value>)>{
 let token=headers.get("authorization").and_then(|h|h.to_str().ok()).and_then(|h|h.strip_prefix("Bearer ")).unwrap_or("");
 let sid=body["sessionId"].as_str().unwrap_or("");let did=body["deviceId"].as_str().unwrap_or("");
 if token.is_empty()||sid.is_empty()||did.is_empty(){return Err(api_error(StatusCode::UNAUTHORIZED,"Missing device credentials."));}
 let mut sessions=st.sessions.lock().await;let s=sessions.get_mut(sid).ok_or_else(||api_error(StatusCode::NOT_FOUND,"Session not found."))?;
 let valid=s.devices.get(did).map(|d|secure_eq(&d.token_hash,&hash(token))).unwrap_or(false);
 if !valid{return Err(api_error(StatusCode::UNAUTHORIZED,"Invalid device credentials."));}
 s.devices.remove(did);Ok((StatusCode::OK,Json(json!({"revoked":1}))))
}

async fn ws_route(ws:WebSocketUpgrade,State(st):State<Arc<AppState>>)->impl IntoResponse{ws.max_message_size(128*1024).on_upgrade(move|socket|handle_socket(socket,st))}
async fn handle_socket(mut socket:WebSocket,st:Arc<AppState>){
 let first=tokio::time::timeout(std::time::Duration::from_secs(10),socket.recv()).await;
 let Ok(Some(Ok(Message::Text(text))))=first else{let _=socket.close().await;return;};
 let Ok(auth)=serde_json::from_str::<Value>(&text)else{let _=socket.close().await;return;};
 let sid=auth["sessionId"].as_str().unwrap_or("").to_string();let token=auth["token"].as_str().unwrap_or("").to_string();
 let did={let sessions=st.sessions.lock().await;sessions.get(&sid).and_then(|s|s.devices.iter().find(|(_,d)|secure_eq(&d.token_hash,&hash(&token))).map(|(id,_)|id.clone()))};
 let Some(did)=did else{let _=socket.send(Message::Text(json!({"v":PROTOCOL,"type":"auth_error","message":"Device authentication failed."}).to_string())).await;let _=socket.close().await;return;};
 let _=socket.send(Message::Text(json!({"v":PROTOCOL,"type":"auth_ok","role":"controller","sessionId":sid,"deviceId":did,"hostInfo":st.host_info,"hostOnline":true,"controllers":[],"nowPlaying":null}).to_string())).await;
 let mut last_seq=0u64;
 while let Some(Ok(msg))=socket.recv().await{match msg{
  Message::Text(raw)=>{let Ok(v)=serde_json::from_str::<Value>(&raw)else{continue;};if v["type"]=="ping"{let _=socket.send(Message::Text(json!({"v":PROTOCOL,"type":"pong","t":v["t"]}).to_string())).await;continue;}if v["type"]=="disconnect"{break;}if v["type"]!="input"{continue;}let seq=v["seq"].as_u64().unwrap_or(0);if seq<=last_seq{continue;}last_seq=seq;let result={let mut input=st.input.lock().unwrap();apply_input(&mut input,&v["payload"])};if let Err(e)=result{let _=socket.send(Message::Text(json!({"v":PROTOCOL,"type":"error","code":"input_unsupported","message":e}).to_string())).await;}}
  Message::Close(_)=>break,_=>{}
 }}
 let mut input=st.input.lock().unwrap();release_all(&mut input);
}
fn map_key(key:&str,code:&str)->Option<Key>{Some(match key.to_lowercase().as_str(){
 "control"|"ctrl"=>Key::Control,"shift"=>Key::Shift,"alt"=>Key::Alt,"meta"|"command"|"super"=>Key::Meta,
 "enter"|"return"=>Key::Return,"escape"|"esc"=>Key::Escape,"backspace"=>Key::Backspace,"tab"=>Key::Tab," " | "space"=>Key::Space,
 "arrowup"=>Key::UpArrow,"arrowdown"=>Key::DownArrow,"arrowleft"=>Key::LeftArrow,"arrowright"=>Key::RightArrow,
 "delete"=>Key::Delete,"home"=>Key::Home,"end"=>Key::End,"pageup"=>Key::PageUp,"pagedown"=>Key::PageDown,
 _=>{if code.starts_with("Key")&&code.len()==4{Key::Unicode(code.chars().last()?.to_ascii_lowercase())}else if code.starts_with("Digit")&&code.len()==6{Key::Unicode(code.chars().last()?)}else if key.chars().count()==1{Key::Unicode(key.chars().next()?)}else{return None;}}
})}
fn release_all(e:&mut Enigo){
 for k in [Key::Control,Key::Shift,Key::Alt,Key::Meta,Key::Space,Key::Escape,Key::Tab,Key::Backspace,Key::Return,Key::UpArrow,Key::DownArrow,Key::LeftArrow,Key::RightArrow,Key::Unicode('w'),Key::Unicode('a'),Key::Unicode('s'),Key::Unicode('d'),Key::Unicode('e'),Key::Unicode('q'),Key::Unicode('c'),Key::Unicode('v')]{let _=e.key(k,Direction::Release);}
 for b in [Button::Left,Button::Right,Button::Middle]{let _=e.button(b,Direction::Release);}
}
fn set_key(e:&mut Enigo,key:Key,pressed:bool)->Result<(),String>{e.key(key,if pressed{Direction::Press}else{Direction::Release}).map_err(|x|x.to_string())}
fn apply_gamepad(e:&mut Enigo,p:&Value)->Result<(),String>{
 let control=p["control"].as_str().unwrap_or("");let action=p["action"].as_str().unwrap_or("");
 if action=="axis"{
  let value=p["value"].as_f64().unwrap_or(0.0);
  match control{
   "lt"=>set_key(e,Key::Control,value>0.35)?,
   "rt"=>set_key(e,Key::Alt,value>0.35)?,
   "left_stick"=>{
    let x=p["x"].as_f64().unwrap_or(0.0);let y=p["y"].as_f64().unwrap_or(0.0);
    set_key(e,Key::Unicode('a'),x< -0.28)?;set_key(e,Key::Unicode('d'),x>0.28)?;
    set_key(e,Key::Unicode('w'),y< -0.28)?;set_key(e,Key::Unicode('s'),y>0.28)?;
   },
   "right_stick"=>{
    let x=(p["x"].as_f64().unwrap_or(0.0)*18.0).round() as i32;
    let y=(p["y"].as_f64().unwrap_or(0.0)*18.0).round() as i32;
    if x!=0||y!=0{e.move_mouse(x,y,Coordinate::Rel).map_err(|x|x.to_string())?;}
   },_=>{}
  }return Ok(());
 }
 let key=match control{
  "dpad_up"=>Key::UpArrow,"dpad_down"=>Key::DownArrow,"dpad_left"=>Key::LeftArrow,"dpad_right"=>Key::RightArrow,
  "a"=>Key::Space,"b"=>Key::Escape,"x"=>Key::Unicode('e'),"y"=>Key::Unicode('q'),
  "lb"=>Key::Shift,"rb"=>Key::Tab,"ls"=>Key::Unicode('c'),"rs"=>Key::Unicode('v'),
  "select"=>Key::Backspace,"start"=>Key::Return,"home"=>Key::Meta,
  _=>return Ok(())
 };
 set_key(e,key,action=="down")
}
fn apply_media(e:&mut Enigo,command:&str)->Result<(),String>{
 let key=match command{
  "play_pause"=>Key::MediaPlayPause,"prev"=>Key::MediaPrevTrack,"next"=>Key::MediaNextTrack,
  "vol_up"=>Key::VolumeUp,"vol_down"=>Key::VolumeDown,"mute"=>Key::VolumeMute,
  "stop"=>{
   #[cfg(target_os="macos")] { return Err("The current macOS Enigo backend does not expose a media-stop key.".into()); }
   #[cfg(not(target_os="macos"))] { Key::MediaStop }
  },
  _=>return Err("Unknown media command.".into())
 };
 e.key(key,Direction::Click).map_err(|x|x.to_string())
}
fn apply_input(e: &mut Enigo, p: &Value) -> Result<(), String> {
    match p["type"].as_str().unwrap_or("") {
        "mouse_move" => {
            let x = p["dx"].as_f64().unwrap_or(0.0).round() as i32;
            let y = p["dy"].as_f64().unwrap_or(0.0).round() as i32;
            e.move_mouse(x, y, Coordinate::Rel).map_err(|x| x.to_string())?;
        }
        "mouse_button" => {
            let button = match p["button"].as_str().unwrap_or("left") {
                "right" => Button::Right,
                "middle" => Button::Middle,
                _ => Button::Left,
            };
            let direction = match p["action"].as_str().unwrap_or("click") {
                "down" => Direction::Press,
                "up" => Direction::Release,
                _ => Direction::Click,
            };
            e.button(button, direction).map_err(|x| x.to_string())?;
        }
        "mouse_scroll" => {
            let sx = p["sx"].as_f64().unwrap_or(0.0).round() as i32;
            let sy = p["sy"].as_f64().unwrap_or(0.0).round() as i32;
            if sy != 0 {
                e.scroll(sy / 20, Axis::Vertical).map_err(|x| x.to_string())?;
            }
            if sx != 0 {
                e.scroll(sx / 20, Axis::Horizontal).map_err(|x| x.to_string())?;
            }
        }
        "key_event" => {
            if let Some(key) = map_key(
                p["key"].as_str().unwrap_or(""),
                p["code"].as_str().unwrap_or(""),
            ) {
                let direction = if p["action"] == "down" {
                    Direction::Press
                } else {
                    Direction::Release
                };
                e.key(key, direction).map_err(|x| x.to_string())?;
            }
        }
        "text_input" => {
            let text = p["text"].as_str().unwrap_or("");
            if text.len() <= 128 {
                e.text(text).map_err(|x| x.to_string())?;
            }
        }
        "shortcut" => {
            let id = p["id"].as_str().unwrap_or("");
            let key = match id {
                "copy" => Some(Key::Unicode('c')),
                "paste" => Some(Key::Unicode('v')),
                "cut" => Some(Key::Unicode('x')),
                "undo" => Some(Key::Unicode('z')),
                "select_all" => Some(Key::Unicode('a')),
                "save" => Some(Key::Unicode('s')),
                "find" => Some(Key::Unicode('f')),
                "new_tab" => Some(Key::Unicode('t')),
                "refresh" => Some(Key::Unicode('r')),
                "slide_prev" => Some(Key::LeftArrow),
                "slide_next" => Some(Key::RightArrow),
                "present_start" => Some(Key::F5),
                "present_end" => Some(Key::Escape),
                "black_screen" => Some(Key::Unicode('b')),
                _ => None,
            };
            if let Some(key) = key {
                let needs_modifier = matches!(
                    id,
                    "copy" | "paste" | "cut" | "undo" | "select_all" | "save" | "find" | "new_tab" | "refresh"
                );
                if needs_modifier {
                    let modifier = if cfg!(target_os = "macos") {
                        Key::Meta
                    } else {
                        Key::Control
                    };
                    e.key(modifier, Direction::Press).map_err(|x| x.to_string())?;
                    e.key(key, Direction::Click).map_err(|x| x.to_string())?;
                    e.key(modifier, Direction::Release).map_err(|x| x.to_string())?;
                } else {
                    e.key(key, Direction::Click).map_err(|x| x.to_string())?;
                }
            }
        }
        "release_all" => release_all(e),
        "gamepad" => apply_gamepad(e, p)?,
        "media" => apply_media(e, p["command"].as_str().unwrap_or(""))?,
        "presentation" => {
            match p["command"].as_str().unwrap_or("") {
                "start" => {
                    e.key(Key::F5, Direction::Click).map_err(|x| x.to_string())?;
                }
                "end" => {
                    e.key(Key::Escape, Direction::Click).map_err(|x| x.to_string())?;
                }
                "prev" => {
                    e.key(Key::LeftArrow, Direction::Click).map_err(|x| x.to_string())?;
                }
                "next" => {
                    e.key(Key::RightArrow, Direction::Click).map_err(|x| x.to_string())?;
                }
                "black_screen" => {
                    e.key(Key::Unicode('b'), Direction::Click).map_err(|x| x.to_string())?;
                }
                "white_screen" => {
                    e.key(Key::Unicode('w'), Direction::Click).map_err(|x| x.to_string())?;
                }
                "laser_on" | "laser_off" => {
                    let modifier = if cfg!(target_os = "macos") {
                        Key::Meta
                    } else {
                        Key::Control
                    };
                    e.key(modifier, Direction::Press).map_err(|x| x.to_string())?;
                    e.key(Key::Unicode('l'), Direction::Click).map_err(|x| x.to_string())?;
                    e.key(modifier, Direction::Release).map_err(|x| x.to_string())?;
                }
                "laser_move" => {
                    let (width, height) = e.main_display().map_err(|x| x.to_string())?;
                    let x = (p["x"].as_f64().unwrap_or(0.5) * width as f64).round() as i32;
                    let y = (p["y"].as_f64().unwrap_or(0.5) * height as f64).round() as i32;
                    e.move_mouse(x, y, Coordinate::Abs).map_err(|x| x.to_string())?;
                }
                _ => {}
            }
        }
        "power" | "display" | "system" => {
            return Err("This operating-system action is not implemented by the current desktop engine build.".into());
        }
        _ => {}
    }
    Ok(())
}
#[tokio::main]async fn main(){let input=match Enigo::new(&Settings::default()){Ok(x)=>x,Err(e)=>{eprintln!("Could not initialise native input: {e}");std::process::exit(2);}};
 let st=Arc::new(AppState{sessions:Mutex::new(HashMap::new()),input:StdMutex::new(input),host_info:host_info()});
 let app=Router::new().route("/api/pair/create",post(create_pair)).route("/api/pair/verify",post(verify_pair)).route("/api/discover",get(discover)).route("/api/pair/revoke",delete(revoke_pair)).route("/ws",get(ws_route)).with_state(st.clone()).layer(
  CorsLayer::new()
   .allow_origin([
    HeaderValue::from_static("https://localhost"),
    HeaderValue::from_static("capacitor://localhost"),
    HeaderValue::from_static("http://localhost:5173"),
   ])
   .allow_methods([Method::GET,Method::POST,Method::DELETE,Method::OPTIONS])
   .allow_headers([header::CONTENT_TYPE,header::AUTHORIZATION])
 );
 let addr=SocketAddr::from(([0,0,0,0],PORT));println!("CURSORH Native Desktop Engine · {} · {}",st.host_info["platform"],st.host_info["arch"]);
 println!("Native mouse and keyboard input is initialised. Allow private-network access if prompted.");
 let listener=tokio::net::TcpListener::bind(addr).await.expect("Port 47832 is unavailable");let _=create_pair(State(st)).await;
 if let Err(e)=axum::serve(listener,app).await{eprintln!("Engine stopped: {e}");}
}
