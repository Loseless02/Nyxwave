//! Discord status card ("Oynuyor Nyxwave") over the Discord app's local pipe.
//! No SDK and no network: the front end builds the activity JSON, a worker thread keeps one
//! connection open, reconnects when Discord starts later, and closing it clears the card.

use std::fs::{File, OpenOptions};
use std::io::{self, Read, Write};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::time::Duration;

pub enum Msg {
    Set { client: String, activity: String },
    Clear,
}

pub struct Discord {
    tx: Mutex<Sender<Msg>>,
    status: Arc<Mutex<String>>,
}

impl Discord {
    pub fn start() -> Self {
        let (tx, rx) = channel();
        let status = Arc::new(Mutex::new("off".to_string()));
        let st = status.clone();
        std::thread::spawn(move || run(rx, st));
        Discord { tx: Mutex::new(tx), status }
    }

    pub fn send(&self, m: Msg) {
        if let Ok(tx) = self.tx.lock() {
            let _ = tx.send(m);
        }
    }

    /// "off", "waiting" (Discord not running), "ok", or "error:<Discord's message>"
    pub fn status(&self) -> String {
        self.status.lock().map(|s| s.clone()).unwrap_or_default()
    }
}

fn frame(op: u32, json: &str) -> Vec<u8> {
    let mut v = Vec::with_capacity(8 + json.len());
    v.extend_from_slice(&op.to_le_bytes());
    v.extend_from_slice(&(json.len() as u32).to_le_bytes());
    v.extend_from_slice(json.as_bytes());
    v
}

fn read_frame(f: &mut File) -> io::Result<(u32, String)> {
    let mut head = [0u8; 8];
    f.read_exact(&mut head)?;
    let op = u32::from_le_bytes([head[0], head[1], head[2], head[3]]);
    let len = u32::from_le_bytes([head[4], head[5], head[6], head[7]]) as usize;
    if len > 1 << 20 {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "frame too large"));
    }
    let mut body = vec![0u8; len];
    f.read_exact(&mut body)?;
    Ok((op, String::from_utf8_lossy(&body).into_owned()))
}

/// Discord listens on discord-ipc-0..9; the handshake answers READY (op 1) or closes (op 2).
fn connect(client: &str) -> Result<File, String> {
    let mut last = None;
    for i in 0..10 {
        let Ok(mut f) = OpenOptions::new().read(true).write(true).open(format!(r"\\.\pipe\discord-ipc-{i}")) else {
            continue;
        };
        let hello = format!(r#"{{"v":1,"client_id":"{client}"}}"#);
        if f.write_all(&frame(0, &hello)).is_err() {
            continue;
        }
        match read_frame(&mut f) {
            Ok((1, _)) => return Ok(f),
            Ok((_, body)) => last = Some(message(&body)),
            Err(_) => {}
        }
    }
    Err(last.map_or_else(|| "waiting".to_string(), |m| format!("error:{m}")))
}

/// The "message" field of an error reply, without pulling in a JSON parser.
fn message(body: &str) -> String {
    body.split(r#""message":""#)
        .nth(1)
        .and_then(|s| s.split('"').next())
        .unwrap_or("Discord bağlantıyı reddetti")
        .to_string()
}

fn run(rx: Receiver<Msg>, status: Arc<Mutex<String>>) {
    let set = |s: String| {
        if let Ok(mut g) = status.lock() {
            *g = s;
        }
    };
    let mut conn: Option<(String, File)> = None; // connection and the app id it was opened for
    let mut want: Option<(String, String)> = None; // (app id, activity json)
    let mut nonce = 0u64;
    loop {
        // While there is a card to show but no Discord, try again every 15 seconds.
        let msg = if want.is_some() && conn.is_none() {
            match rx.recv_timeout(Duration::from_secs(15)) {
                Ok(m) => Some(m),
                Err(RecvTimeoutError::Timeout) => None,
                Err(RecvTimeoutError::Disconnected) => return,
            }
        } else {
            match rx.recv() {
                Ok(m) => Some(m),
                Err(_) => return,
            }
        };
        match msg {
            Some(Msg::Set { client, activity }) => want = Some((client, activity)),
            Some(Msg::Clear) => want = None,
            None => {}
        }
        // Turned off, or a different app id: closing the pipe clears the card in Discord.
        let stale = match (&conn, &want) {
            (Some((c, _)), Some((w, _))) => c != w,
            (Some(_), None) => true,
            _ => false,
        };
        if stale {
            conn = None;
        }
        let Some((client, activity)) = &want else {
            set("off".into());
            continue;
        };
        if conn.is_none() {
            match connect(client) {
                Ok(f) => conn = Some((client.clone(), f)),
                Err(e) => {
                    set(e);
                    continue;
                }
            }
        }
        let Some((_, f)) = conn.as_mut() else { continue };
        nonce += 1;
        let payload = format!(
            r#"{{"cmd":"SET_ACTIVITY","args":{{"pid":{},"activity":{}}},"nonce":"{}"}}"#,
            std::process::id(),
            activity,
            nonce
        );
        let reply = f.write_all(&frame(1, &payload)).and_then(|_| read_frame(f));
        match reply {
            Ok((1, body)) if body.contains(r#""evt":"ERROR""#) => set(format!("error:{}", message(&body))),
            Ok((1, _)) => set("ok".into()),
            _ => {
                // Discord was closed: forget the pipe and retry on the 15-second timer.
                conn = None;
                set("waiting".into());
            }
        }
    }
}
