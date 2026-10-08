//! The kernel engine: execution against a long-lived Jupyter kernel.
//!
//! The script engine starts a fresh process per block, so nothing survives
//! between them. That is why `session=` was parsed and then ignored — there was
//! nowhere for a session to live. A kernel is a process that stays up and holds
//! its own state, which is exactly what the attribute always meant.
//!
//! Speaking the Jupyter protocol also means every kernel anyone has already
//! written becomes available, and that kernels report rich output — images,
//! HTML, JSON — rather than only the bytes a process wrote to stdout.

use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr};
use std::path::PathBuf;
use std::time::{Duration, Instant};

use jupyter_protocol::{
    ConnectionInfo, ExecuteRequest, ExecutionState, JupyterMessage, JupyterMessageContent,
    KernelInfoRequest, MediaType, Transport,
};
use jupyter_zmq_client::{
    create_client_iopub_connection, create_client_shell_connection_with_identity,
    list_kernelspecs_with_jupyter_paths, peer_identity_for_session, peek_ports, ClientIoPubConnection,
    ClientShellConnection, KernelspecDir,
};
use serde::{Deserialize, Serialize};
use tokio::process::Child;

use super::languages::LanguageSpec;
use super::sandbox::{StreamKind, StreamSink};

/// A kernel installed on this machine.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct KernelInfo {
    pub name: String,
    pub display_name: String,
    pub language: String,
}

/// One piece of a kernel's answer, in the form the document will show it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum RichOutput {
    Text { text: String },
    Html { html: String },
    Markdown { markdown: String },
    Json { json: String },
    /// Base64 payload, as the protocol delivers it.
    Image { mime: String, base64: String },
    Svg { svg: String },
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct KernelOutcome {
    pub stdout: String,
    pub stderr: String,
    pub success: bool,
    pub outputs: Vec<RichOutput>,
}

/// Every installed kernelspec, as names the user can recognise.
pub async fn discover() -> Vec<KernelInfo> {
    list_kernelspecs_with_jupyter_paths()
        .await
        .into_iter()
        .map(|spec| KernelInfo {
            name: spec.kernel_name.clone(),
            display_name: spec.kernelspec.display_name.clone(),
            language: spec.kernelspec.language.clone(),
        })
        .collect()
}

/// The kernelspec that can run a language, if one is installed.
///
/// A language's `kernel_hints` are consulted in order, so a language with
/// several possible kernels gets the preferred one.
pub async fn kernelspec_for(spec: &LanguageSpec) -> Option<KernelspecDir> {
    let installed = list_kernelspecs_with_jupyter_paths().await;

    for hint in spec.kernel_hints {
        let hinted = installed
            .iter()
            .find(|k| k.kernelspec.language.eq_ignore_ascii_case(hint));
        if let Some(found) = hinted {
            return Some(found.clone());
        }
    }

    installed
        .into_iter()
        .find(|k| k.kernelspec.language.eq_ignore_ascii_case(spec.id))
}

/// A running kernel and the sockets talking to it.
pub struct KernelSession {
    child: Child,
    shell: ClientShellConnection,
    iopub: ClientIoPubConnection,
    connection_file: PathBuf,
    pub kernel_name: String,
    pub language: String,
    last_used: Instant,
}

impl KernelSession {
    pub async fn launch(spec: KernelspecDir) -> Result<Self, String> {
        let session_id = uuid::Uuid::new_v4().to_string();
        let ip = IpAddr::V4(Ipv4Addr::LOCALHOST);

        let ports = peek_ports(ip, 5)
            .await
            .map_err(|e| format!("No free ports for a kernel: {e}"))?;

        let connection_info = ConnectionInfo {
            transport: Transport::TCP,
            ip: ip.to_string(),
            shell_port: ports[0],
            iopub_port: ports[1],
            stdin_port: ports[2],
            control_port: ports[3],
            hb_port: ports[4],
            key: uuid::Uuid::new_v4().to_string(),
            signature_scheme: "hmac-sha256".to_string(),
            kernel_name: Some(spec.kernel_name.clone()),
        };

        // The kernel reads its ports and signing key from this file, so it has
        // to exist before the process starts.
        let connection_file =
            std::env::temp_dir().join(format!("frontmatter-kernel-{session_id}.json"));
        std::fs::write(
            &connection_file,
            serde_json::to_string(&connection_info).map_err(|e| e.to_string())?,
        )
        .map_err(|e| format!("Failed to write kernel connection file: {e}"))?;

        let kernel_name = spec.kernel_name.clone();
        let language = spec.kernelspec.language.clone();

        let mut command = spec
            .command(&connection_file, None, None)
            .map_err(|e| format!("Kernel {kernel_name} cannot be started: {e}"))?;
        command.kill_on_drop(true);

        let child = command
            .spawn()
            .map_err(|e| format!("Failed to start kernel {kernel_name}: {e}"))?;

        // Shell and stdin must share a ZMQ identity for the protocol to route
        // replies back to this client.
        let identity = peer_identity_for_session(&session_id)
            .map_err(|e| format!("Failed to derive a kernel identity: {e}"))?;

        let shell = create_client_shell_connection_with_identity(
            &connection_info,
            &session_id,
            identity,
        )
        .await
        .map_err(|e| format!("Failed to connect to kernel {kernel_name}: {e}"))?;

        let iopub = create_client_iopub_connection(&connection_info, "", &session_id)
            .await
            .map_err(|e| format!("Failed to subscribe to kernel {kernel_name}: {e}"))?;

        let mut session = KernelSession {
            child,
            shell,
            iopub,
            connection_file,
            kernel_name,
            language,
            last_used: Instant::now(),
        };

        // A kernel can take seconds to boot; nothing may be sent to it until it
        // is listening and this client is receiving.
        session.wait_until_ready(Duration::from_secs(30)).await?;

        Ok(session)
    }

    pub fn idle_for(&self) -> Duration {
        self.last_used.elapsed()
    }

    /// Waits until the kernel is up and this client's iopub subscription is
    /// actually receiving.
    ///
    /// A ZeroMQ SUB socket does not start receiving the instant `connect`
    /// returns: the subscription has to reach the publisher first, and anything
    /// published in the meantime is dropped. Without this, the first block run
    /// after opening a session would silently receive no output and wait for an
    /// `idle` that had already gone past.
    ///
    /// Rather than sleep for a guessed interval, poll the kernel with
    /// `kernel_info_request` until something comes back on iopub — the arrival
    /// of any message is the proof that the subscription is live.
    pub async fn wait_until_ready(&mut self, timeout: Duration) -> Result<(), String> {
        let deadline = Instant::now() + timeout;

        while Instant::now() < deadline {
            let probe: JupyterMessage = KernelInfoRequest {}.into();
            if self.shell.send(probe).await.is_err() {
                // The kernel may not have bound its shell socket yet.
                tokio::time::sleep(Duration::from_millis(25)).await;
                continue;
            }

            match tokio::time::timeout(Duration::from_millis(150), self.iopub.read()).await {
                Ok(Ok(_)) => return Ok(()),
                Ok(Err(e)) => return Err(format!("Kernel connection failed: {e}")),
                Err(_) => continue,
            }
        }

        Err(format!(
            "Kernel {} did not respond within {} seconds",
            self.kernel_name,
            timeout.as_secs()
        ))
    }

    /// Runs code and collects everything the kernel says about it.
    ///
    /// Completion is signalled by the kernel returning to `idle` on iopub, not
    /// by the shell reply, because output can still arrive after the reply.
    pub async fn execute(
        &mut self,
        code: &str,
        timeout: Duration,
        sink: Option<StreamSink>,
    ) -> Result<KernelOutcome, String> {
        self.last_used = Instant::now();

        let request: JupyterMessage = ExecuteRequest::new(code.to_string()).into();
        let request_id = request.header.msg_id.clone();

        self.shell
            .send(request)
            .await
            .map_err(|e| format!("Failed to send code to the kernel: {e}"))?;

        let mut outcome = KernelOutcome { success: true, ..Default::default() };

        let collected = tokio::time::timeout(timeout, async {
            loop {
                let message = match self.iopub.read().await {
                    Ok(message) => message,
                    Err(e) => return Err(format!("Lost contact with the kernel: {e}")),
                };

                // iopub is a broadcast channel; other clients' traffic is not
                // this run's business.
                let belongs_to_us = message
                    .parent_header
                    .as_ref()
                    .map(|parent| parent.msg_id == request_id)
                    .unwrap_or(false);
                if !belongs_to_us {
                    continue;
                }

                if absorb(&mut outcome, message.content, sink.as_ref()) {
                    return Ok(());
                }
            }
        })
        .await;

        match collected {
            Ok(Ok(())) => Ok(outcome),
            Ok(Err(e)) => Err(e),
            Err(_) => {
                // The kernel survives; only this request is abandoned.
                Err(format!("Execution timed out after {} seconds", timeout.as_secs()))
            }
        }
    }

    pub async fn shutdown(mut self) {
        let _ = self.child.kill().await;
        let _ = std::fs::remove_file(&self.connection_file);
    }
}

impl Drop for KernelSession {
    fn drop(&mut self) {
        // `kill_on_drop` handles the process; the connection file is ours.
        let _ = std::fs::remove_file(&self.connection_file);
    }
}

/// Folds one iopub message into the outcome. Returns true when the run is over.
///
/// A kernel publishes output as it is produced, so `sink` forwards each chunk
/// straight on rather than making the caller wait for the run to finish.
fn absorb(
    outcome: &mut KernelOutcome,
    content: JupyterMessageContent,
    sink: Option<&StreamSink>,
) -> bool {
    match content {
        JupyterMessageContent::StreamContent(stream) => {
            let kind = match stream.name {
                jupyter_protocol::Stdio::Stdout => {
                    outcome.stdout.push_str(&stream.text);
                    StreamKind::Stdout
                }
                jupyter_protocol::Stdio::Stderr => {
                    outcome.stderr.push_str(&stream.text);
                    StreamKind::Stderr
                }
            };
            if let Some(sink) = sink {
                sink(kind, &stream.text);
            }
            false
        }

        JupyterMessageContent::ExecuteResult(result) => {
            collect_media(outcome, result.data);
            false
        }

        JupyterMessageContent::DisplayData(display) => {
            collect_media(outcome, display.data);
            false
        }

        JupyterMessageContent::ErrorOutput(error) => {
            outcome.success = false;
            let traceback = error.traceback.join("\n");
            if traceback.trim().is_empty() {
                outcome.stderr.push_str(&format!("{}: {}", error.ename, error.evalue));
            } else {
                outcome.stderr.push_str(&traceback);
            }
            false
        }

        // Idle means the kernel has finished with this request and will send
        // nothing further for it.
        JupyterMessageContent::Status(status) => {
            matches!(status.execution_state, ExecutionState::Idle)
        }

        _ => false,
    }
}

fn collect_media(outcome: &mut KernelOutcome, media: jupyter_protocol::Media) {
    for item in media.content {
        let output = match item {
            MediaType::Plain(text) => RichOutput::Text { text },
            // A kernel can return any HTML at all, and it lands in a document
            // other people open. Scripts and event handlers are stripped here,
            // at the boundary, rather than trusted downstream.
            MediaType::Html(html) => RichOutput::Html { html: ammonia::clean(&html) },
            MediaType::Markdown(markdown) => RichOutput::Markdown { markdown },
            MediaType::Svg(svg) => RichOutput::Svg { svg },
            MediaType::Png(base64) => RichOutput::Image { mime: "image/png".into(), base64 },
            MediaType::Jpeg(base64) => RichOutput::Image { mime: "image/jpeg".into(), base64 },
            MediaType::Gif(base64) => RichOutput::Image { mime: "image/gif".into(), base64 },
            MediaType::Json(value) => RichOutput::Json {
                json: serde_json::to_string(&value).unwrap_or_default(),
            },
            // Anything else has no representation in a Markdown document.
            _ => continue,
        };
        outcome.outputs.push(output);
    }
}

/// Live kernels, keyed by workspace and session name.
#[derive(Default)]
pub struct KernelRegistry {
    sessions: HashMap<String, KernelSession>,
}

pub fn session_key(workspace: &str, session: &str) -> String {
    format!("{workspace}\u{0}{session}")
}

/// Selects the session keys belonging to one workspace.
///
/// The separator is a NUL, which cannot occur in a path or a session name, so
/// a workspace never matches another whose path merely starts the same way.
pub fn keys_under_workspace(keys: &[String], workspace: &str) -> Vec<String> {
    let prefix = format!("{workspace}\u{0}");
    let mut found: Vec<String> =
        keys.iter().filter(|k| k.starts_with(&prefix)).cloned().collect();
    found.sort();
    found
}

impl KernelRegistry {
    pub fn get_mut(&mut self, key: &str) -> Option<&mut KernelSession> {
        self.sessions.get_mut(key)
    }

    pub fn insert(&mut self, key: String, session: KernelSession) {
        self.sessions.insert(key, session);
    }

    pub fn take(&mut self, key: &str) -> Option<KernelSession> {
        self.sessions.remove(key)
    }

    pub fn keys(&self) -> Vec<String> {
        self.sessions.keys().cloned().collect()
    }

    /// Every session belonging to a workspace, for teardown when it closes.
    pub fn keys_for_workspace(&self, workspace: &str) -> Vec<String> {
        keys_under_workspace(&self.keys(), workspace)
    }

    /// Sessions untouched for longer than `max_idle`.
    pub fn idle_keys(&self, max_idle: Duration) -> Vec<String> {
        self.sessions
            .iter()
            .filter(|(_, session)| session.idle_for() > max_idle)
            .map(|(key, _)| key.clone())
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use jupyter_protocol::{ErrorOutput, Media, Status, StreamContent};
    use jupyter_zmq_client::{CannedResponse, TestKernel, TestKernelConfig};

    fn idle() -> JupyterMessageContent {
        JupyterMessageContent::Status(Status { execution_state: ExecutionState::Idle })
    }

    fn stream(text: &str, to: jupyter_protocol::Stdio) -> JupyterMessageContent {
        JupyterMessageContent::StreamContent(StreamContent { name: to, text: text.to_string() })
    }

    #[test]
    fn stdout_and_stderr_are_kept_apart() {
        let mut outcome = KernelOutcome { success: true, ..Default::default() };

        absorb(&mut outcome, stream("out", jupyter_protocol::Stdio::Stdout), None);
        absorb(&mut outcome, stream("err", jupyter_protocol::Stdio::Stderr), None);

        assert_eq!(outcome.stdout, "out");
        assert_eq!(outcome.stderr, "err");
        assert!(outcome.success);
    }

    #[test]
    fn streamed_chunks_accumulate_in_order() {
        let mut outcome = KernelOutcome { success: true, ..Default::default() };

        for chunk in ["one ", "two ", "three"] {
            absorb(&mut outcome, stream(chunk, jupyter_protocol::Stdio::Stdout), None);
        }

        assert_eq!(outcome.stdout, "one two three");
    }

    #[test]
    fn streamed_chunks_are_forwarded_as_they_arrive() {
        // Without this the caller only sees output once the kernel goes idle,
        // which for a long cell is the entire run.
        let seen = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let recorder = seen.clone();
        let sink: StreamSink = std::sync::Arc::new(move |kind, text: &str| {
            recorder.lock().unwrap().push((kind, text.to_string()));
        });

        let mut outcome = KernelOutcome { success: true, ..Default::default() };
        absorb(&mut outcome, stream("first ", jupyter_protocol::Stdio::Stdout), Some(&sink));
        absorb(&mut outcome, stream("oops", jupyter_protocol::Stdio::Stderr), Some(&sink));
        absorb(&mut outcome, stream("second", jupyter_protocol::Stdio::Stdout), Some(&sink));

        assert_eq!(
            *seen.lock().unwrap(),
            vec![
                (StreamKind::Stdout, "first ".to_string()),
                (StreamKind::Stderr, "oops".to_string()),
                (StreamKind::Stdout, "second".to_string()),
            ]
        );
        // The accumulated result is unchanged by streaming.
        assert_eq!(outcome.stdout, "first second");
        assert_eq!(outcome.stderr, "oops");
    }

    #[test]
    fn rich_output_is_not_streamed_as_though_it_were_text() {
        // Images and HTML are rendered into the document at the end; sending
        // them down the text channel would show base64 in the progress area.
        let seen = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let recorder = seen.clone();
        let sink: StreamSink = std::sync::Arc::new(move |_, text: &str| {
            recorder.lock().unwrap().push(text.to_string());
        });

        let mut outcome = KernelOutcome { success: true, ..Default::default() };
        absorb(
            &mut outcome,
            JupyterMessageContent::DisplayData(jupyter_protocol::DisplayData::new(Media::new(
                vec![MediaType::Png("iVBORw0KGgo=".into())],
            ))),
            Some(&sink),
        );

        assert!(seen.lock().unwrap().is_empty());
        assert_eq!(outcome.outputs.len(), 1);
    }

    #[test]
    fn an_idle_status_ends_the_run_and_nothing_else_does() {
        let mut outcome = KernelOutcome { success: true, ..Default::default() };

        assert!(!absorb(&mut outcome, stream("x", jupyter_protocol::Stdio::Stdout), None));
        assert!(!absorb(
            &mut outcome,
            JupyterMessageContent::Status(Status { execution_state: ExecutionState::Busy }),
            None,
        ));
        assert!(absorb(&mut outcome, idle(), None));
    }

    #[test]
    fn an_error_fails_the_run_and_reports_its_traceback() {
        let mut outcome = KernelOutcome { success: true, ..Default::default() };

        absorb(
            &mut outcome,
            JupyterMessageContent::ErrorOutput(ErrorOutput {
                ename: "ValueError".into(),
                evalue: "bad".into(),
                traceback: vec!["Traceback:".into(), "  ValueError: bad".into()],
            }),
            None,
        );

        assert!(!outcome.success);
        assert!(outcome.stderr.contains("ValueError: bad"));
    }

    #[test]
    fn an_error_without_a_traceback_still_says_what_happened() {
        let mut outcome = KernelOutcome { success: true, ..Default::default() };

        absorb(
            &mut outcome,
            JupyterMessageContent::ErrorOutput(ErrorOutput {
                ename: "ValueError".into(),
                evalue: "bad".into(),
                traceback: vec![],
            }),
            None,
        );

        assert!(!outcome.success);
        assert_eq!(outcome.stderr, "ValueError: bad");
    }

    #[test]
    fn html_output_is_stripped_of_anything_executable() {
        let mut outcome = KernelOutcome { success: true, ..Default::default() };

        collect_media(
            &mut outcome,
            Media::new(vec![MediaType::Html(
                "<p onclick=\"steal()\">safe</p><script>steal()</script>".into(),
            )]),
        );

        let RichOutput::Html { html } = &outcome.outputs[0] else { panic!("expected html") };
        assert!(html.contains("safe"), "content should survive: {html}");
        assert!(!html.contains("script"), "script tag survived: {html}");
        assert!(!html.contains("onclick"), "event handler survived: {html}");
    }

    #[test]
    fn rich_media_is_mapped_to_what_a_document_can_show() {
        let mut outcome = KernelOutcome { success: true, ..Default::default() };

        collect_media(
            &mut outcome,
            Media::new(vec![
                MediaType::Png("iVBORw0KGgo=".into()),
                MediaType::Html("<b>hi</b>".into()),
                MediaType::Plain("fallback".into()),
                MediaType::Svg("<svg/>".into()),
            ]),
        );

        assert_eq!(
            outcome.outputs,
            vec![
                RichOutput::Image { mime: "image/png".into(), base64: "iVBORw0KGgo=".into() },
                RichOutput::Html { html: "<b>hi</b>".into() },
                RichOutput::Text { text: "fallback".into() },
                RichOutput::Svg { svg: "<svg/>".into() },
            ]
        );
    }

    #[test]
    fn session_keys_separate_workspaces_that_share_a_session_name() {
        assert_ne!(session_key("/a", "analysis"), session_key("/b", "analysis"));
    }

    #[test]
    fn only_the_closing_workspaces_sessions_are_selected() {
        let keys = vec![
            session_key("/ws-a", "one"),
            session_key("/ws-a", "two"),
            session_key("/ws-b", "one"),
            // A path that merely starts with the same characters.
            session_key("/ws-a-archive", "one"),
        ];

        assert_eq!(
            keys_under_workspace(&keys, "/ws-a"),
            vec![session_key("/ws-a", "one"), session_key("/ws-a", "two")]
        );
        assert_eq!(keys_under_workspace(&keys, "/nowhere"), Vec::<String>::new());
    }

    #[tokio::test]
    async fn a_session_runs_code_and_returns_what_the_kernel_streamed() {
        let config = TestKernelConfig::new().with_response(
            "greet",
            CannedResponse {
                outputs: vec![stream("hello from the kernel", jupyter_protocol::Stdio::Stdout)],
            },
        );
        let (handle, connection_info) =
            TestKernel::start_ephemeral(config).await.expect("test kernel");

        let mut session = connect(&connection_info).await;
        let outcome = session.execute("greet", Duration::from_secs(10), None).await.unwrap();

        assert_eq!(outcome.stdout, "hello from the kernel");
        assert!(outcome.success);

        handle.abort();
    }

    #[tokio::test]
    async fn state_persists_between_runs_on_one_session() {
        // What `session=` always meant, and what the script engine cannot do:
        // two separate executions against the same live kernel.
        let config = TestKernelConfig::new()
            .with_response("set", CannedResponse { outputs: vec![stream("stored", jupyter_protocol::Stdio::Stdout)] })
            .with_response("get", CannedResponse { outputs: vec![stream("recalled", jupyter_protocol::Stdio::Stdout)] });
        let (handle, connection_info) =
            TestKernel::start_ephemeral(config).await.expect("test kernel");

        let mut session = connect(&connection_info).await;

        let first = session.execute("set", Duration::from_secs(10), None).await.unwrap();
        let second = session.execute("get", Duration::from_secs(10), None).await.unwrap();

        assert_eq!(first.stdout, "stored");
        assert_eq!(second.stdout, "recalled");

        handle.abort();
    }

    #[tokio::test]
    async fn a_kernel_error_is_reported_as_a_failed_run() {
        let config = TestKernelConfig::new().with_response(
            "boom",
            CannedResponse {
                outputs: vec![JupyterMessageContent::ErrorOutput(ErrorOutput {
                    ename: "RuntimeError".into(),
                    evalue: "exploded".into(),
                    traceback: vec!["RuntimeError: exploded".into()],
                })],
            },
        );
        let (handle, connection_info) =
            TestKernel::start_ephemeral(config).await.expect("test kernel");

        let mut session = connect(&connection_info).await;
        let outcome = session.execute("boom", Duration::from_secs(10), None).await.unwrap();

        assert!(!outcome.success);
        assert!(outcome.stderr.contains("exploded"));

        handle.abort();
    }

    /// Builds a session around an already-running test kernel.
    async fn connect(connection_info: &ConnectionInfo) -> KernelSession {
        let session_id = uuid::Uuid::new_v4().to_string();

        // The kernel binds its sockets after `start_ephemeral` returns, so a
        // connection attempted immediately is refused. Retry rather than sleep
        // for a guessed interval.
        let (shell, iopub) = {
            let mut attempt = 0;
            loop {
                let identity = peer_identity_for_session(&session_id).unwrap();
                let connected = async {
                    let shell = create_client_shell_connection_with_identity(
                        connection_info,
                        &session_id,
                        identity,
                    )
                    .await?;
                    let iopub =
                        create_client_iopub_connection(connection_info, "", &session_id).await?;
                    Ok::<_, jupyter_zmq_client::RuntimeError>((shell, iopub))
                }
                .await;

                match connected {
                    Ok(pair) => break pair,
                    Err(e) if attempt >= 40 => panic!("kernel never accepted a connection: {e}"),
                    Err(_) => {
                        attempt += 1;
                        tokio::time::sleep(Duration::from_millis(25)).await;
                    }
                }
            }
        };

        let mut session = KernelSession {
            // The kernel is owned by the test harness, so this session has no
            // child of its own to manage.
            child: tokio::process::Command::new("true").spawn().unwrap(),
            shell,
            iopub,
            connection_file: std::env::temp_dir().join("frontmatter-kernel-test-unused.json"),
            kernel_name: "test".into(),
            language: "test".into(),
            last_used: Instant::now(),
        };

        session
            .wait_until_ready(Duration::from_secs(10))
            .await
            .expect("test kernel never became ready");
        session
    }
}
