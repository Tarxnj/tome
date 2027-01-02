use std::io::{self, Read, Write};
use std::net::TcpStream;
use std::process::Child;
use std::thread;
use std::time::{Duration, Instant};

fn budget(deadline: Instant) -> io::Result<Duration> {
    let left = deadline.saturating_duration_since(Instant::now());
    if left.is_zero() {
        return Err(io::ErrorKind::TimedOut.into());
    }
    Ok(left.min(Duration::from_secs(2)))
}

fn check_host(port: u16, deadline: Instant) -> io::Result<bool> {
    let address = ([127, 0, 0, 1], port).into();
    let mut socket = TcpStream::connect_timeout(&address, budget(deadline)?)?;
    socket.set_write_timeout(Some(budget(deadline)?))?;
    write!(
        socket,
        "GET /api/health HTTP/1.0\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n"
    )?;
    let mut reply = [0; 8192];
    let mut used = 0;
    while used < reply.len() {
        socket.set_read_timeout(Some(budget(deadline)?))?;
        let bytes = socket.read(&mut reply[used..])?;
        if bytes == 0 {
            break;
        }
        used += bytes;
    }
    let Ok(reply) = std::str::from_utf8(&reply[..used]) else {
        return Ok(false);
    };
    let Some((headers, body)) = reply.split_once("\r\n\r\n") else {
        return Ok(false);
    };
    if headers.split_whitespace().nth(1) != Some("200") {
        return Ok(false);
    }
    let health: serde_json::Value = serde_json::from_str(body)?;
    Ok(health["ok"] == true && health["service"] == "tome")
}

pub fn wait_for_host(port: u16, timeout: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if check_host(port, deadline).unwrap_or(false) && Instant::now() <= deadline {
            return true;
        }
        thread::sleep(
            deadline
                .saturating_duration_since(Instant::now())
                .min(Duration::from_millis(120)),
        );
    }
    false
}

pub struct ForegroundHost(pub Child);

#[derive(Clone)]
pub struct DesktopHost(std::sync::Arc<std::sync::Mutex<Option<ForegroundHost>>>);

impl DesktopHost {
    pub fn new(child: Option<ForegroundHost>) -> Self {
        Self(std::sync::Arc::new(std::sync::Mutex::new(child)))
    }

    // A minimized or idle window may receive no events for the entire update.
    pub fn wait_for_update(&self) -> bool {
        loop {
            {
                let mut child = self.0.lock().unwrap_or_else(|e| e.into_inner());
                let Some(host) = child.as_mut() else {
                    return false;
                };
                match host.0.try_wait() {
                    Ok(None) => (),
                    Ok(Some(status)) => {
                        child.take();
                        return status.code() == Some(75);
                    }
                    Err(error) => {
                        eprintln!("Could not check the tome host: {error}");
                        return false;
                    }
                }
            }
            thread::sleep(Duration::from_millis(250));
        }
    }

    pub fn stop(&self) {
        let child = self.0.lock().unwrap_or_else(|e| e.into_inner()).take();
        drop(child);
    }
}

impl Drop for ForegroundHost {
    fn drop(&mut self) {
        if let Err(error) = terminate(&mut self.0, Duration::from_secs(5)) {
            eprintln!("Could not stop the tome host: {error}");
        }
    }
}

fn terminate(child: &mut Child, grace: Duration) -> io::Result<()> {
    if child.try_wait()?.is_some() {
        return Ok(());
    }
    #[cfg(unix)]
    {
        use rustix::process::{kill_process, Pid, Signal};
        match kill_process(Pid::from_child(child), Signal::TERM) {
            Ok(()) => (),
            Err(rustix::io::Errno::SRCH) => return child.wait().map(|_| ()),
            Err(error) => return Err(error.into()),
        }
    }
    // Closing the private lifetime pipe lets the host drain on Windows too.
    #[cfg(windows)]
    drop(child.stdin.take());
    let deadline = Instant::now() + grace;
    loop {
        if child.try_wait()?.is_some() {
            return Ok(());
        }
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            break;
        }
        thread::sleep(remaining.min(Duration::from_millis(25)));
    }
    child.kill()?;
    child.wait().map(|_| ())
}

#[test]
fn launcher_checks_the_service_on_the_configured_port() {
    use std::net::TcpListener;
    for (body, expected) in [
        (r#"{"ok":true}"#, false),
        (r#"{"ok":true,"service":"tome"}"#, true),
        (r#"{"ok":false,"service":"tome"}"#, false),
    ] {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = thread::spawn(move || {
            use std::io::{BufRead, BufReader, Write};
            let (mut socket, _) = listener.accept().unwrap();
            let mut request = BufReader::new(&socket).lines().map(Result::unwrap);
            assert_eq!(request.next().unwrap(), "GET /api/health HTTP/1.0");
            assert!(request.any(|line| line.is_empty()));
            write!(socket, "HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n{body}").unwrap();
        });
        let ready = check_host(port, Instant::now() + Duration::from_secs(1)).unwrap();
        server.join().unwrap();
        assert_eq!(ready, expected);
    }
}

#[test]
fn a_bound_port_can_warm_up_before_reporting_health() {
    use std::io::{BufRead, BufReader, Write};
    let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let port = listener.local_addr().unwrap().port();
    let server = thread::spawn(move || {
        for status in ["503 Busy", "200 OK"] {
            let (mut socket, _) = listener.accept().unwrap();
            let mut request = BufReader::new(&socket).lines().map(Result::unwrap);
            assert!(request.any(|line| line.is_empty()));
            writeln!(
                socket,
                "HTTP/1.0 {status}\r\n\r\n{{\"ok\":true,\"service\":\"tome\"}}"
            )
            .unwrap();
        }
    });
    assert!(wait_for_host(port, Duration::from_secs(2)));
    server.join().unwrap();
}

#[test]
fn a_silent_listener_cannot_extend_the_startup_deadline() {
    let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let port = listener.local_addr().unwrap().port();
    let start = Instant::now();
    assert!(!wait_for_host(port, Duration::from_millis(100)));
    assert!(start.elapsed() < Duration::from_secs(1));
}

#[cfg(all(test, unix))]
#[test]
fn shutdown_reaps_responsive_and_stuck_hosts() {
    use std::os::unix::process::ExitStatusExt;
    use std::process::{Command, Stdio};
    for (handler, responsive) in [("process.exit(23)", true), ("", false)] {
        let mut child = Command::new("node")
            .args([
                "-e",
                &format!("process.on('SIGTERM', () => {{ {handler} }}); process.stdin.resume(); process.stdout.write('x');"),
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        child
            .stdout
            .take()
            .unwrap()
            .read_exact(&mut [0; 1])
            .unwrap();
        let start = Instant::now();
        let grace = Duration::from_millis(400);
        terminate(&mut child, grace).unwrap();
        let status = child.try_wait().unwrap().unwrap();
        if responsive {
            assert_eq!(status.code(), Some(23));
        } else {
            assert!(start.elapsed() >= grace);
            assert_eq!(status.signal(), Some(9));
        }
        terminate(&mut child, grace).unwrap();
    }
}

#[cfg(all(test, unix))]
#[test]
fn abandoning_startup_reaps_the_foreground_host() {
    use rustix::process::{test_kill_process, Pid};
    use std::process::Command;
    let child = Command::new("node")
        .args(["-e", "setTimeout(() => {}, 10000)"])
        .spawn()
        .unwrap();
    let pid = Pid::from_child(&child);
    drop(ForegroundHost(child));
    assert_eq!(test_kill_process(pid), Err(rustix::io::Errno::SRCH));
}

#[cfg(all(test, unix))]
#[test]
fn only_a_completed_install_requests_a_new_desktop() {
    for code in [0, 1, 75] {
        let mut child = std::process::Command::new("sh")
            .args(["-c", &format!("exit {code}")])
            .spawn()
            .unwrap();
        child.wait().unwrap();
        let host = DesktopHost::new(Some(ForegroundHost(child)));
        assert_eq!(host.wait_for_update(), code == 75);
        assert!(!host.wait_for_update());
    }
}

#[cfg(all(test, unix))]
#[test]
fn a_finished_host_is_reaped_while_the_desktop_stays_open() {
    use rustix::process::{test_kill_process, Pid};
    use std::process::{Command, Stdio};

    let child = Command::new("node")
        .args(["-e", "process.stdin.resume()"])
        .stdin(Stdio::piped())
        .spawn()
        .unwrap();
    let pid = Pid::from_child(&child);
    let host = DesktopHost::new(Some(ForegroundHost(child)));
    let (tx, rx) = std::sync::mpsc::channel();
    let watcher = host.clone();
    thread::spawn(move || tx.send(watcher.wait_for_update()).unwrap());
    drop(host.0.lock().unwrap().as_mut().unwrap().0.stdin.take());
    assert!(!rx.recv_timeout(Duration::from_secs(3)).unwrap());
    assert_eq!(test_kill_process(pid), Err(rustix::io::Errno::SRCH));
}
