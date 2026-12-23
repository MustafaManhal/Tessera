//! GitLab CLI response parsing and remote recognition.
use crate::pulls::{CiState, PullRequest};
use serde_json::Value;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MergeRequest {
    pub pull_request: PullRequest,
    pub ci_state: Option<CiState>,
}

pub fn parse_remote(value: &str) -> Option<(String, String)> {
    let remote = value.trim();
    let (host, path) = if let Some(value) = remote.strip_prefix("git@") {
        let (host, path) = value.split_once(':')?;
        (host.to_owned(), path.to_owned())
    } else {
        let rest = ["https://", "http://", "ssh://", "git://"]
            .iter()
            .find_map(|scheme| remote.strip_prefix(scheme))?;
        let (authority, path) = rest.split_once('/')?;
        let host = authority.rsplit('@').next()?.split(':').next()?;
        (host.to_owned(), path.to_owned())
    };
    if !host.eq_ignore_ascii_case("gitlab.com") {
        return None;
    }
    let slug = path
        .trim_start_matches('/')
        .trim_end_matches('/')
        .strip_suffix(".git")
        .unwrap_or(path.trim_start_matches('/').trim_end_matches('/'));
    if slug.is_empty()
        || slug
            .split('/')
            .any(|part| part.is_empty() || part == ".." || part == ".")
    {
        return None;
    }
    Some((host.to_ascii_lowercase(), slug.to_owned()))
}

pub fn parse_merge_request(json: &str) -> Result<MergeRequest, String> {
    let value: Value = serde_json::from_str(json).map_err(|error| format!("glab returned invalid JSON: {error}"))?;
    let number = value
        .get("iid")
        .and_then(|iid| iid.as_i64().or_else(|| iid.as_str()?.parse().ok()))
        .ok_or_else(|| "glab's merge request JSON has no IID.".to_owned())?;
    let title = value
        .get("title")
        .and_then(Value::as_str)
        .ok_or_else(|| "glab's merge request JSON has no title.".to_owned())?;
    let raw_state = value
        .get("state")
        .and_then(Value::as_str)
        .ok_or_else(|| "glab's merge request JSON has no state.".to_owned())?;
    let merged = raw_state == "merged";
    let state = match raw_state {
        "opened" | "open" => "open",
        "closed" | "merged" => "closed",
        other => return Err(format!("glab returned an unknown merge request state: {other}")),
    };
    let url = value
        .get("web_url")
        .and_then(Value::as_str)
        .ok_or_else(|| "glab's merge request JSON has no web URL.".to_owned())?;
    let merge_status = value.get("merge_status").and_then(Value::as_str);
    let detailed_merge_status = value
        .get("detailed_merge_status")
        .and_then(Value::as_str)
        .map(str::to_owned)
        .or_else(|| merge_status.map(str::to_owned));
    let mergeable = match merge_status {
        Some("can_be_merged") => Some(true),
        Some("cannot_be_merged") => Some(false),
        _ => None,
    };
    let ci_state = value
        .pointer("/pipeline/status")
        .and_then(Value::as_str)
        .and_then(parse_ci_state);
    Ok(MergeRequest {
        pull_request: PullRequest {
            number,
            title: title.to_owned(),
            state: state.into(),
            draft: value.get("draft").and_then(Value::as_bool).unwrap_or(false),
            merged,
            html_url: url.to_owned(),
            head_sha: value
                .get("sha")
                .and_then(Value::as_str)
                .or_else(|| value.pointer("/diff_refs/head_sha").and_then(Value::as_str))
                .map(str::to_owned),
            mergeable,
            mergeable_state: detailed_merge_status,
        },
        ci_state,
    })
}

fn parse_ci_state(status: &str) -> Option<CiState> {
    match status {
        "success" => Some(CiState::Success),
        "failed" | "canceled" => Some(CiState::Failing),
        "created" | "pending" | "running" | "preparing" | "waiting_for_resource" | "scheduled" | "manual" => {
            Some(CiState::Pending)
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_glab_merge_request_json() {
        let request = parse_merge_request(include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/tests/fixtures/gitlab_mr.json"
        )))
        .unwrap();
        assert_eq!(request.pull_request.number, 17);
        assert_eq!(request.pull_request.title, "Keep the terminal responsive");
        assert_eq!(request.pull_request.state, "open");
        assert!(request.pull_request.draft);
        assert_eq!(
            request.pull_request.html_url,
            "https://gitlab.com/acme/tessera/-/merge_requests/17"
        );
        assert_eq!(request.pull_request.mergeable, Some(true));
        assert_eq!(request.pull_request.mergeable_state.as_deref(), Some("mergeable"));
        assert_eq!(request.ci_state, Some(CiState::Success));
    }

    #[test]
    fn parses_merged_and_closed_states() {
        let json = r#"{"iid":3,"title":"Ship","state":"merged","web_url":"https://gitlab.com/a/b/-/merge_requests/3"}"#;
        let request = parse_merge_request(json).unwrap();
        assert!(request.pull_request.merged);
        assert_eq!(request.pull_request.state, "closed");
        assert!(parse_merge_request(r#"{"iid":3,"title":"Ship","state":"locked","web_url":"u"}"#).is_err());
    }

    #[test]
    fn recognizes_gitlab_clone_urls() {
        for (remote, slug) in [
            (
                "https://gitlab.com/group/subgroup/project.git",
                "group/subgroup/project",
            ),
            ("git@gitlab.com:group/subgroup/project.git", "group/subgroup/project"), // scan:allow (an SSH remote, not an address)
            ("ssh://git@gitlab.com/group/project.git", "group/project"), // scan:allow (an SSH remote, not an address)
        ] {
            assert_eq!(parse_remote(remote), Some(("gitlab.com".into(), slug.into())));
        }
        assert_eq!(parse_remote("https://github.com/group/project.git"), None);
        assert_eq!(parse_remote("git@gitlab.com:group/../project"), None); // scan:allow (an SSH remote, not an address)
    }
}
