use std::{
    io::{self, Read, Write},
    time::{Duration, Instant},
};

use serde_json::{Value, json};

#[cfg(windows)]
type Stream = std::fs::File;
#[cfg(unix)]
type Stream = std::os::unix::net::UnixStream;

#[cfg(windows)]
fn connect() -> io::Result<Stream> {
    use std::{
        fs::OpenOptions,
        os::windows::{fs::OpenOptionsExt, io::AsRawHandle},
        ptr,
    };
    use windows_sys::Win32::System::Pipes::{PIPE_NOWAIT, SetNamedPipeHandleState};

    for index in 0..10 {
        let Ok(pipe) = OpenOptions::new()
            .read(true)
            .write(true)
            .security_qos_flags(0) // SECURITY_ANONYMOUS
            .open(format!(r"\\.\pipe\discord-ipc-{index}"))
        else {
            continue;
        };
        // SAFETY: pipe owns the live handle, and the mode pointer is valid for this call.
        if unsafe {
            SetNamedPipeHandleState(pipe.as_raw_handle(), &PIPE_NOWAIT, ptr::null(), ptr::null())
        } != 0
        {
            return Ok(pipe);
        }
    }
    Err(io::ErrorKind::NotConnected.into())
}

#[cfg(unix)]
fn connect() -> io::Result<Stream> {
    let dir = ["XDG_RUNTIME_DIR", "TMPDIR", "TMP", "TEMP"]
        .into_iter()
        .filter_map(std::env::var_os)
        .find(|s| !s.is_empty())
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| "/tmp".into());
    for index in 0..10 {
        if let Ok(stream) = Stream::connect(dir.join(format!("discord-ipc-{index}"))) {
            stream.set_nonblocking(true)?;
            return Ok(stream);
        }
    }
    Err(io::ErrorKind::NotConnected.into())
}

#[cfg(windows)]
fn readable(pipe: &Stream) -> io::Result<bool> {
    use std::{os::windows::io::AsRawHandle, ptr::null_mut};
    use windows_sys::Win32::System::Pipes::PeekNamedPipe;
    let mut available = 0;
    // SAFETY: only the available byte count is requested. The pipe remains owned by this thread.
    let ok = unsafe {
        PeekNamedPipe(
            pipe.as_raw_handle(),
            null_mut(),
            0,
            null_mut(),
            &mut available,
            null_mut(),
        )
    };
    if ok == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(available != 0)
}

// Discord IPC uses a little-endian opcode and byte count, followed by JSON.
const HANDSHAKE: u32 = 0;
const FRAME: u32 = 1;
const CLOSE: u32 = 2;
const PING: u32 = 3;
const PONG: u32 = 4;
const MAX_BYTES: usize = 64 * 1024;

fn send(stream: &mut impl Write, opcode: u32, body: &[u8]) -> io::Result<()> {
    let mut packet = Vec::with_capacity(8 + body.len());
    packet.extend(opcode.to_le_bytes());
    packet.extend((body.len() as u32).to_le_bytes());
    packet.extend_from_slice(body);
    stream.write_all(&packet)
}

fn next_packet(bytes: &mut Vec<u8>) -> io::Result<Option<(u32, Vec<u8>)>> {
    if bytes.len() < 8 {
        return Ok(None);
    }
    let opcode = u32::from_le_bytes(bytes[..4].try_into().unwrap());
    let len = u32::from_le_bytes(bytes[4..8].try_into().unwrap()) as usize;
    if len > MAX_BYTES {
        return Err(io::ErrorKind::InvalidData.into());
    }
    if bytes.len() < 8 + len {
        return Ok(None);
    }
    let body = bytes[8..8 + len].to_vec();
    bytes.drain(..8 + len);
    Ok(Some((opcode, body)))
}

pub(super) struct Client<S = Stream> {
    stream: S,
    bytes: Vec<u8>,
    ready: bool,
    nonce: u64,
    waiting: Option<Instant>,
}

impl Client {
    pub(super) fn connect(id: &str) -> io::Result<Self> {
        Self::start(connect()?, id)
    }

    pub(super) fn poll(&mut self) -> io::Result<()> {
        #[cfg(windows)]
        if !readable(&self.stream)? {
            return self.check_timeout();
        }
        let mut chunk = [0; 8192];
        match self.stream.read(&mut chunk) {
            Ok(0) => return Err(io::ErrorKind::UnexpectedEof.into()),
            Ok(n) => self.consume(&chunk[..n])?,
            Err(e) if e.kind() == io::ErrorKind::WouldBlock => (),
            Err(e) => return Err(e),
        }
        self.check_timeout()
    }

    fn check_timeout(&self) -> io::Result<()> {
        if self
            .waiting
            .is_some_and(|t| t.elapsed() > Duration::from_secs(8))
        {
            return Err(io::ErrorKind::TimedOut.into());
        }
        Ok(())
    }
}

impl<S: Write> Client<S> {
    fn start(mut stream: S, id: &str) -> io::Result<Self> {
        send(
            &mut stream,
            HANDSHAKE,
            &serde_json::to_vec(&json!({"v":1,"client_id":id}))?,
        )?;
        Ok(Self {
            stream,
            bytes: Vec::new(),
            ready: false,
            nonce: 0,
            waiting: Some(Instant::now()),
        })
    }

    fn consume(&mut self, bytes: &[u8]) -> io::Result<()> {
        self.bytes.extend_from_slice(bytes);
        while let Some((opcode, body)) = next_packet(&mut self.bytes)? {
            match opcode {
                PING => send(&mut self.stream, PONG, &body)?,
                PONG => (),
                FRAME => {
                    let event: Value = serde_json::from_slice(&body)?;
                    if event["evt"] == "ERROR" {
                        return Err(io::ErrorKind::InvalidData.into());
                    }
                    if !self.ready && event["evt"] == "READY" {
                        self.ready = true;
                        self.waiting = None;
                    } else if event["cmd"] == "SET_ACTIVITY"
                        && event["nonce"].as_str().and_then(|s| s.parse::<u64>().ok())
                            == Some(self.nonce)
                    {
                        self.waiting = None;
                    }
                }
                CLOSE => return Err(io::ErrorKind::ConnectionAborted.into()),
                _ => return Err(io::ErrorKind::InvalidData.into()),
            }
        }
        Ok(())
    }

    pub(super) fn idle(&self) -> bool {
        self.ready && self.waiting.is_none()
    }

    pub(super) fn set(&mut self, activity: &Value) -> io::Result<()> {
        self.nonce += 1;
        let request = json!({
            "cmd": "SET_ACTIVITY",
            "args": {"pid": std::process::id(), "activity":activity},
            "nonce": self.nonce.to_string()
        });
        send(&mut self.stream, FRAME, &serde_json::to_vec(&request)?)?;
        self.waiting = Some(Instant::now());
        Ok(())
    }

    pub(super) fn clear(&mut self) {
        if self.nonce > 0 {
            let _ = self.set(&Value::Null);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn packet(opcode: u32, body: Value) -> Vec<u8> {
        let mut bytes = Vec::new();
        send(&mut bytes, opcode, &serde_json::to_vec(&body).unwrap()).unwrap();
        bytes
    }

    fn outgoing(client: &mut Client<Vec<u8>>, expected: u32) -> Value {
        let (opcode, bytes) = next_packet(&mut client.stream).unwrap().unwrap();
        assert_eq!(opcode, expected);
        serde_json::from_slice(&bytes).unwrap()
    }

    #[test]
    fn handshake_partial_reads_ping_activity_acknowledgement_and_clear() {
        let id = "123456789012345678";
        let mut client = Client::start(Vec::new(), id).unwrap();
        assert_eq!(
            outgoing(&mut client, HANDSHAKE),
            json!({"v":1, "client_id":id})
        );
        let mut frames = packet(FRAME, json!({"evt":"READY"}));
        frames.extend(packet(PING, json!({"nonce":"ping"})));
        client.consume(&frames[..9]).unwrap();
        assert!(!client.idle());
        client.consume(&frames[9..]).unwrap();
        assert!(client.idle());
        assert_eq!(outgoing(&mut client, PONG), json!({"nonce":"ping"}));
        let activity = json!({"type":2,"details":"Track"});
        client.set(&activity).unwrap();
        let request = outgoing(&mut client, FRAME);
        assert_eq!(request["args"]["activity"], activity);
        assert_eq!(request["args"]["pid"], std::process::id());
        assert_eq!(request["cmd"], "SET_ACTIVITY");
        client
            .consume(&packet(FRAME, json!({"cmd":"SET_ACTIVITY","nonce":"0"})))
            .unwrap();
        assert!(!client.idle());
        client
            .consume(&packet(
                FRAME,
                json!({"cmd":"SET_ACTIVITY","nonce":request["nonce"]}),
            ))
            .unwrap();
        assert!(client.idle());
        client.clear();
        assert_eq!(
            outgoing(&mut client, FRAME)["args"]["activity"],
            Value::Null
        );
    }

    #[test]
    fn errors_and_oversized_frames_end_the_session() {
        for bytes in [
            packet(CLOSE, json!({"code":4000})),
            packet(FRAME, json!({"evt":"ERROR"})),
            vec![1, 0, 0, 0, 255, 255, 255, 255],
        ] {
            let mut client = Client::start(Vec::new(), "123456789012345678").unwrap();
            assert!(client.consume(&bytes).is_err());
        }
    }

    #[test]
    #[ignore = "requires Discord desktop running locally"]
    fn discord_accepts_aurelis_application_id_without_publishing() {
        let mut client = Client::connect(super::super::DEFAULT_APPLICATION_ID)
            .expect("connect to Discord desktop with the AURELIS Application ID");
        while !client.idle() {
            client.poll().expect("Discord should accept the handshake");
            std::thread::sleep(Duration::from_millis(25));
        }
    }
}
