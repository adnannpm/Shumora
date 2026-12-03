#![cfg(unix)]
use shumora_tauri::askpass::{Bridge, Broker, Reply, SOCKET_ENV, TOKEN_ENV, exchange};
use std::{
    sync::{Arc, mpsc},
    thread,
    time::Duration,
};

#[test]
fn private_socket_rejects_wrong_tokens_and_can_reuse_an_explicitly_remembered_ssh_key() {
    let broker = Arc::new(Broker::default());
    let answer = broker.clone();
    let bridge = Bridge::start(broker, move |prompt| {
        assert_eq!(prompt.key.as_deref(), Some("ssh:/tmp/test-key"));
        assert!(answer.reply(Reply {
            request_id: prompt.request_id,
            passphrase: Some("dummy".into()),
            remember: true,
            ..Default::default()
        }));
    })
    .unwrap();
    let vars = bridge.environment(std::path::Path::new("/unused"));
    let get = |name| &vars.iter().find(|(key, _)| *key == name).unwrap().1;
    let socket = get(SOCKET_ENV);
    let key = get(TOKEN_ENV).to_str().unwrap();
    let prompt = "Enter passphrase for key '/tmp/test-key': ";
    assert_eq!(exchange(socket, "bad-token".into(), prompt.into()), None);
    assert_eq!(
        exchange(socket, key.into(), prompt.into()).as_deref(),
        Some("dummy")
    );
    assert_eq!(
        exchange(socket, key.into(), prompt.into()).as_deref(),
        Some("dummy")
    );
    let path = socket.clone();
    drop(bridge);
    assert!(!path.exists());
}

#[test]
fn matches_the_prompt_id_without_reusing_or_persisting_unselected_credentials() {
    let broker = Arc::new(Broker::default());
    let (send, receive) = mpsc::channel();
    let worker = broker.clone();
    let result = thread::spawn(move || {
        worker.request(
            "Password for unknown helper".into(),
            Duration::from_secs(2),
            |prompt| send.send(prompt).unwrap(),
        )
    });
    let prompt = receive.recv_timeout(Duration::from_secs(2)).unwrap();
    assert!(!broker.reply(Reply {
        request_id: "other".into(),
        passphrase: Some("wrong".into()),
        ..Default::default()
    }));
    assert!(broker.reply(Reply {
        request_id: prompt.request_id.clone(),
        passphrase: Some("test-value".into()),
        ..Default::default()
    }));
    assert_eq!(result.join().unwrap().as_deref(), Some("test-value"));
    assert!(!broker.reply(Reply {
        request_id: prompt.request_id,
        ..Default::default()
    }));
    assert_eq!(
        broker.request("Password for unknown helper".into(), Duration::ZERO, |_| {}),
        None
    );
}
