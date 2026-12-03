use shumora_tauri::{
    commit_message::{checked_messages, clean_message, valid_model},
    git_review::CommitContext,
};

#[test]
fn accepts_a_reviewed_staged_diff_and_blocks_sensitive_files_or_content() {
    let mut context = CommitContext {
        recent: vec!["fix: previous".into()],
        stat: "file.rs | 1 +".into(),
        patch: "diff --git a/file.rs b/file.rs\n+let x = 1;".into(),
        truncated: false,
    };
    let prompt = checked_messages("provider/model", &context).unwrap();
    assert!(prompt.to_string().contains("+let x = 1;"));
    context.stat = "config/.env.production | 1 +".into();
    assert!(checked_messages("provider/model", &context).is_err());
    context.stat = "file.rs | 1 +".into();
    context.patch = "+api_key = 'example_dummy_value'".into();
    assert!(checked_messages("provider/model", &context).is_err());
    assert!(!valid_model("../model\nAuthorization"));
}

#[test]
fn only_returns_a_single_summary_line_from_model_output() {
    assert_eq!(
        clean_message("<think>ignored</think>\n```text\nfix: restore tabs\n```"),
        Some("fix: restore tabs".into())
    );
    assert_eq!(clean_message("<think>ignored"), None);
    assert_eq!(
        clean_message("fix: retain the index\n\nMore details"),
        Some("fix: retain the index".into())
    );
}
