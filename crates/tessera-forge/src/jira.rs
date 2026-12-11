//! Jira Cloud REST v3 search. Credentials are supplied by the desktop keychain boundary.
use crate::issues::Issue;
use reqwest::{Client, Url};
use serde_json::Value;
use std::{net::IpAddr, time::Duration};

pub const DEFAULT_JQL: &str = "assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC";

pub fn normalize_site_url(value: &str) -> Result<String, String> {
    let url = Url::parse(value.trim()).map_err(|_| "Enter a valid Jira site URL.".to_owned())?;
    let raw_host = url
        .host_str()
        .ok_or_else(|| "Enter a valid Jira site URL.".to_owned())?
        .to_ascii_lowercase();
    let host = raw_host.trim_end_matches('.');
    let ip_host = host.trim_start_matches('[').trim_end_matches(']');
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || (url.path() != "/" && !url.path().is_empty())
        || url.query().is_some()
        || url.fragment().is_some()
        || url.port().is_some_and(|port| port != 443)
        || !host.contains('.')
        || host == "localhost"
        || host == "local"
        || host.ends_with(".localhost")
        || host.ends_with(".local")
        || host.ends_with(".internal")
        || host.ends_with(".test")
        || ip_host.parse::<IpAddr>().is_ok()
    {
        return Err("Use a public HTTPS Jira site URL, without a path or credentials.".into());
    }
    Ok(format!("https://{host}"))
}

fn client() -> Result<Client, String> {
    crate::tls::client_builder()
        .timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent(concat!("Tessera/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|error| error.to_string())
}

pub fn search_jql(query: Option<&str>) -> String {
    let Some(query) = query.map(str::trim).filter(|query| !query.is_empty()) else {
        return DEFAULT_JQL.into();
    };
    let term: String = query
        .chars()
        .filter(|character| !character.is_control())
        .take(100)
        .collect();
    if term.is_empty() {
        return DEFAULT_JQL.into();
    }
    let escaped = term.replace('\\', "\\\\").replace('"', "\\\"");
    format!(
        "assignee = currentUser() AND statusCategory != Done AND (key = \"{escaped}\" OR text ~ \"{escaped}\") ORDER BY updated DESC"
    )
}

async fn request_json(site_url: &str, email: &str, api_token: &str, path: &str) -> Result<Value, String> {
    let site_url = normalize_site_url(site_url)?;
    let response = client()?
        .get(format!("{site_url}{path}"))
        .basic_auth(email, Some(api_token))
        .header("accept", "application/json")
        .send()
        .await
        .map_err(|error| error.without_url().to_string())?;
    let status = response.status();
    if !status.is_success() {
        return Err(match status.as_u16() {
            401 | 403 => "Jira rejected the email or API token.".into(),
            _ => format!("Jira returned HTTP {}.", status.as_u16()),
        });
    }
    response
        .json()
        .await
        .map_err(|error| format!("Jira returned invalid JSON: {error}"))
}

pub async fn verify_credentials(site_url: &str, email: &str, api_token: &str) -> Result<String, String> {
    let site_url = normalize_site_url(site_url)?;
    if email.trim().is_empty() || api_token.is_empty() {
        return Err("Enter the Atlassian account email and API token.".into());
    }
    request_json(&site_url, email.trim(), api_token, "/rest/api/3/myself").await?;
    Ok(site_url)
}

pub async fn search_issues(
    site_url: &str,
    email: &str,
    api_token: &str,
    query: Option<&str>,
) -> Result<Vec<Issue>, String> {
    let site_url = normalize_site_url(site_url)?;
    let mut endpoint = Url::parse(&format!("{site_url}/rest/api/3/search/jql")).map_err(|error| error.to_string())?;
    endpoint
        .query_pairs_mut()
        .append_pair("jql", &search_jql(query))
        .append_pair("maxResults", "50")
        .append_pair("fields", "summary,description,labels,assignee,status,updated");
    let response = client()?
        .get(endpoint)
        .basic_auth(email, Some(api_token))
        .header("accept", "application/json")
        .send()
        .await
        .map_err(|error| error.without_url().to_string())?;
    let status = response.status();
    if !status.is_success() {
        return Err(match status.as_u16() {
            401 | 403 => "Jira rejected the email or API token.".into(),
            _ => format!("Jira returned HTTP {} while searching issues.", status.as_u16()),
        });
    }
    let response: Value = response
        .json()
        .await
        .map_err(|error| format!("Jira returned invalid JSON: {error}"))?;
    Ok(parse_search_response(&response, &site_url))
}

pub fn parse_search_response(value: &Value, site_url: &str) -> Vec<Issue> {
    value
        .get("issues")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|entry| parse_issue(entry, site_url))
        .collect()
}

fn parse_issue(value: &Value, site_url: &str) -> Option<Issue> {
    let key = value.get("key")?.as_str()?.to_owned();
    let fields = value.get("fields")?;
    let title = fields.get("summary")?.as_str()?.to_owned();
    let number = key.rsplit_once('-')?.1.parse().ok()?;
    let mut body = String::new();
    append_description(fields.get("description")?, &mut body);
    let labels = fields
        .get("labels")
        .and_then(Value::as_array)
        .map(|labels| labels.iter().filter_map(Value::as_str).map(str::to_owned).collect())
        .unwrap_or_default();
    Some(Issue {
        provider: "jira".into(),
        id: value.get("id").and_then(Value::as_str).unwrap_or_default().to_owned(),
        key: key.clone(),
        number,
        title,
        body,
        url: format!("{site_url}/browse/{key}"),
        labels,
        assignee: fields
            .pointer("/assignee/displayName")
            .and_then(Value::as_str)
            .map(str::to_owned),
    })
}

fn append_description(value: &Value, out: &mut String) {
    if let Some(text) = value.get("text").and_then(Value::as_str) {
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(text);
    }
    if let Some(children) = value.get("content").and_then(Value::as_array) {
        for child in children {
            append_description(child, out);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_jira_search_issues_and_adf_description() {
        let value: Value = serde_json::from_str(include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/tests/fixtures/jira_search.json"
        )))
        .unwrap();
        let issues = parse_search_response(&value, "https://acme.atlassian.net");
        assert_eq!(issues.len(), 1);
        let issue = &issues[0];
        assert_eq!(issue.provider, "jira");
        assert_eq!(issue.key, "TES-42");
        assert_eq!(issue.number, 42);
        assert_eq!(issue.title, "Keep the terminal responsive");
        assert_eq!(issue.body, "First paragraph More details.");
        assert_eq!(issue.labels, ["terminal", "performance"]);
        assert_eq!(issue.assignee.as_deref(), Some("Ada Lovelace"));
        assert_eq!(issue.url, "https://acme.atlassian.net/browse/TES-42");
    }

    #[test]
    fn accepts_only_public_https_site_origins() {
        assert_eq!(
            normalize_site_url("https://ACME.atlassian.net/").unwrap(),
            "https://acme.atlassian.net"
        );
        assert!(normalize_site_url("http://acme.atlassian.net").is_err());
        assert!(normalize_site_url("https://127.0.0.1").is_err());
        assert!(normalize_site_url("https://acme.atlassian.net/path").is_err());
    }

    #[test]
    fn builds_safe_jql_for_picker_queries() {
        assert_eq!(search_jql(None), DEFAULT_JQL);
        assert_eq!(
            search_jql(Some("TES-42")),
            "assignee = currentUser() AND statusCategory != Done AND (key = \"TES-42\" OR text ~ \"TES-42\") ORDER BY updated DESC"
        );
        assert!(search_jql(Some("a\" OR assignee = admin")).contains(r#"key = "a\" OR assignee = admin""#));
    }
}
