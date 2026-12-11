use shumora_tauri::diagnostics::version_from_output;

#[test]
fn reports_only_valid_version_tokens_and_never_forwards_arbitrary_output() {
    assert_eq!(version_from_output("v22.9.0\n"), Some("v22.9.0"));
    assert_eq!(
        version_from_output("pi 0.53.1-beta.2\n"),
        Some("0.53.1-beta.2")
    );
    assert_eq!(
        version_from_output("Authorization: Bearer some-secret"),
        None
    );
    assert_eq!(version_from_output("1.2.3 credential=example"), None);
}
