use dom_query::Document;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{fs::File, io::Read, path::Path, sync::LazyLock};
use url::Url;

static NAME: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(?:@[a-z0-9._-]+/)?[a-z0-9][a-z0-9._-]*$").unwrap());
static VERSION: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^[0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?$").unwrap());
const GALLERY: &str = "https://pi.dev";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Installation {
    pub configured: bool,
    pub installed: bool,
    pub installed_version: Option<String>,
    pub source: Option<String>,
}
#[derive(Serialize)]
pub struct Package {
    pub name: String,
    pub description: String,
    pub author: String,
    pub types: Vec<String>,
    pub downloads: u64,
    pub version: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thumbnail: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub repository: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub installation: Option<Installation>,
}
#[derive(Serialize)]
pub struct Page {
    pub items: Vec<Package>,
    pub page: u32,
    pub pages: u32,
}
#[derive(Deserialize)]
pub struct Query {
    pub page: Option<u32>,
    pub search: Option<String>,
    #[serde(rename = "type")]
    pub kind: Option<String>,
    pub sort: Option<String>,
}

pub fn valid_package_name(name: &str) -> bool {
    name.len() <= 214
        && NAME.is_match(name)
        && !name
            .split('/')
            .any(|part| matches!(part.trim_start_matches('@'), "." | ".."))
}
pub fn valid_version(version: &str) -> bool {
    version.len() <= 128 && VERSION.is_match(version)
}
fn limit(text: &str, count: usize) -> String {
    text.chars().take(count).collect()
}
fn safe_url(raw: &str, base: Option<&Url>) -> Option<Url> {
    let url = if let Some(base) = base {
        base.join(raw).ok()?
    } else {
        Url::parse(raw).ok()?
    };
    (url.scheme() == "https" && url.username().is_empty() && url.password().is_none())
        .then_some(url)
}
fn repository(raw: &str) -> Option<String> {
    let raw = raw.strip_prefix("git+").unwrap_or(raw);
    safe_url(raw.strip_suffix(".git").unwrap_or(raw), None).map(Into::into)
}
pub fn catalog_url(page: u32, search: &str, kind: &str, sort: &str) -> Result<Url, String> {
    if !(1..=10_000).contains(&page)
        || search.encode_utf16().count() > 200
        || !["", "extension", "skill", "theme", "prompt"].contains(&kind)
        || !["downloads", "recent", "name"].contains(&sort)
    {
        return Err("Invalid package query".into());
    }
    let mut url = Url::parse(&format!("{GALLERY}/packages")).unwrap();
    url.query_pairs_mut()
        .append_pair("page", &page.to_string())
        .append_pair("name", search)
        .append_pair("type", kind)
        .append_pair("sort", sort);
    Ok(url)
}

pub fn gallery_redirect(location: &str) -> Result<Url, String> {
    let base = Url::parse(GALLERY).unwrap();
    safe_url(location, Some(&base))
        .filter(|url| url.origin() == base.origin() && url.path() == "/packages")
        .ok_or_else(|| "The Pi gallery redirected outside its catalog".into())
}

pub fn parse_catalog(html: &str, page: u32) -> Result<Page, String> {
    let document = Document::from(html);
    let base = Url::parse(GALLERY).unwrap();
    let mut items = Vec::new();
    for card in document.select("[data-package-card=true]").iter().take(300) {
        let name = card.attr_or("data-package-name", "").to_string();
        if !valid_package_name(&name) {
            continue;
        }
        let report = card
            .select_single("a[href*=package-version]")
            .attr_or("href", "");
        let version = base
            .join(&report)
            .ok()
            .and_then(|url| {
                url.query_pairs()
                    .find(|(k, v)| k == "package-version" && valid_version(v))
                    .map(|(_, v)| v.into_owned())
            })
            .unwrap_or_default();
        let repo = card
            .select("a[href]")
            .iter()
            .filter(|link| link.text().trim().eq_ignore_ascii_case("repo"))
            .find_map(|link| repository(&link.attr_or("href", "")));
        items.push(Package {
            name,
            description: limit(&card.select_single(".packages-desc").text(), 2000),
            author: limit(&card.select_single(".packages-meta span").text(), 200),
            types: card
                .attr_or("data-package-types", "")
                .split_whitespace()
                .take(20)
                .map(|item| limit(item, 50))
                .collect(),
            downloads: card
                .attr_or("data-package-downloads", "")
                .parse()
                .unwrap_or_default(),
            version,
            repository: repo,
            thumbnail: None,
            installation: None,
        });
    }
    if items.is_empty() && document.select(".packages-action-bar").is_empty() {
        return Err("The Pi gallery format changed or returned an invalid page".into());
    }
    let pages = document
        .select("a[href]")
        .iter()
        .filter_map(|link| base.join(&link.attr_or("href", "")).ok())
        .filter(|url| url.origin() == base.origin() && url.path() == "/packages")
        .filter_map(|url| {
            url.query_pairs()
                .find(|(key, _)| key == "page")
                .and_then(|(_, n)| n.parse::<u32>().ok())
        })
        .map(|n| n.min(10_000))
        .max()
        .unwrap_or(page)
        .max(page);
    Ok(Page { items, page, pages })
}

fn read_json(path: &Path) -> Result<Option<Value>, String> {
    let file = match File::open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.to_string()),
    };
    let limit = 2 * 1024 * 1024;
    if !file
        .metadata()
        .map_err(|error| error.to_string())?
        .is_file()
    {
        return Err("Invalid package settings file".into());
    }
    let mut bytes = Vec::new();
    file.take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    if bytes.len() as u64 > limit {
        return Err("Package settings exceed the size limit".into());
    }
    serde_json::from_slice(&bytes)
        .map(Some)
        .map_err(|error| error.to_string())
}

pub fn package_status(agent_dir: &Path, name: &str) -> Result<Installation, String> {
    if !valid_package_name(name) {
        return Err("Invalid package name".into());
    }
    let prefix = format!("npm:{name}");
    let settings = read_json(&agent_dir.join("settings.json"))?.unwrap_or(Value::Null);
    let source = match settings.get("packages") {
        None => None,
        Some(entries) => entries
            .as_array()
            .ok_or("Invalid Pi packages configuration")?
            .iter()
            .filter_map(|entry| entry.as_str().or_else(|| entry["source"].as_str()))
            .find(|source| {
                *source == prefix
                    || source
                        .strip_prefix(&prefix)
                        .is_some_and(|suffix| suffix.starts_with('@'))
            })
            .map(str::to_owned),
    };
    let manifest = read_json(
        &agent_dir
            .join("npm/node_modules")
            .join(name)
            .join("package.json"),
    )?;
    let installed_version = manifest.filter(|pkg| pkg["name"] == name).and_then(|pkg| {
        pkg["version"]
            .as_str()
            .filter(|value| valid_version(value))
            .map(str::to_owned)
    });
    Ok(Installation {
        configured: source.is_some(),
        installed: source.is_some() && installed_version.is_some(),
        installed_version,
        source,
    })
}

#[cfg(feature = "desktop")]
pub mod remote {
    use super::*;
    use reqwest::{Client, Response};
    use std::time::Duration;
    const MAX_BODY: usize = 4 * 1024 * 1024;

    pub fn client() -> Result<Client, String> {
        Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(15))
            .build()
            .map_err(|error| error.to_string())
    }
    async fn body(mut response: Response) -> Result<Vec<u8>, String> {
        if !response.status().is_success() {
            return Err(format!(
                "Package service HTTP {}",
                response.status().as_u16()
            ));
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|_| "Could not read package response")?
        {
            if chunk.len() > MAX_BODY - bytes.len() {
                return Err("Package response exceeded the size limit".into());
            }
            bytes.extend_from_slice(&chunk);
        }
        Ok(bytes)
    }
    async fn previews(client: &Client, items: &mut [Package]) {
        let base = Url::parse(GALLERY).unwrap();
        for items in items.chunks_mut(16) {
            let mut url = base.join("/api/packages/preview-media").unwrap();
            for package in items.iter() {
                url.query_pairs_mut().append_pair("name", &package.name);
            }
            let Ok(response) = client.get(url).timeout(Duration::from_secs(3)).send().await else {
                continue;
            };
            let Ok(bytes) = body(response).await else {
                continue;
            };
            let Ok(parsed) = serde_json::from_slice::<Value>(&bytes) else {
                continue;
            };
            if let Some(previews) = parsed["previews"].as_array() {
                for preview in previews {
                    if let Some(package) = items.iter_mut().find(|p| preview["name"] == p.name) {
                        package.thumbnail = preview["media"]["url"]
                            .as_str()
                            .and_then(|url| safe_url(url, Some(&base)))
                            .map(Into::into);
                    }
                }
            }
        }
    }
    pub async fn catalog(client: &Client, query: Query, agent_dir: &Path) -> Result<Page, String> {
        let page = query.page.unwrap_or(1);
        let url = catalog_url(
            page,
            query.search.as_deref().unwrap_or(""),
            query.kind.as_deref().unwrap_or(""),
            query.sort.as_deref().unwrap_or("downloads"),
        )?;
        let mut response = client
            .get(url)
            .send()
            .await
            .map_err(|_| "Could not reach the Pi gallery")?;
        for _ in 0..3 {
            if !response.status().is_redirection() {
                break;
            }
            let destination = response
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|value| value.to_str().ok())
                .ok_or("The Pi gallery redirect had no valid destination")?;
            let url = gallery_redirect(destination)?;
            response = client
                .get(url)
                .send()
                .await
                .map_err(|_| "Could not reach the Pi gallery")?;
        }
        let data = body(response).await?;
        let mut result = parse_catalog(
            std::str::from_utf8(&data).map_err(|_| "Invalid gallery text")?,
            page,
        )?;
        previews(client, &mut result.items).await;
        for item in &mut result.items {
            item.installation = package_status(agent_dir, &item.name).ok();
        }
        Ok(result)
    }
    pub async fn detail(client: &Client, name: &str) -> Result<Package, String> {
        if !valid_package_name(name) {
            return Err("Invalid package name".into());
        }
        let mut url = Url::parse("https://registry.npmjs.org/").unwrap();
        url.path_segments_mut()
            .unwrap()
            .pop_if_empty()
            .push(name)
            .push("latest");
        let bytes = body(
            client
                .get(url)
                .send()
                .await
                .map_err(|_| "Could not reach npm metadata")?,
        )
        .await?;
        let pkg: Value = serde_json::from_slice(&bytes).map_err(|_| "Invalid npm metadata")?;
        let version = pkg["version"]
            .as_str()
            .filter(|v| valid_version(v))
            .ok_or("Invalid npm version")?;
        if pkg["name"] != name {
            return Err("npm metadata did not match the requested package".into());
        }
        let mut item = Package {
            name: name.into(),
            version: version.into(),
            description: limit(pkg["description"].as_str().unwrap_or(""), 2000),
            author: limit(
                pkg["author"]
                    .as_str()
                    .or_else(|| pkg["author"]["name"].as_str())
                    .unwrap_or(""),
                200,
            ),
            downloads: 0,
            types: Vec::new(),
            repository: pkg["repository"]
                .as_str()
                .or_else(|| pkg["repository"]["url"].as_str())
                .and_then(repository),
            thumbnail: None,
            installation: None,
        };
        previews(client, std::slice::from_mut(&mut item)).await;
        Ok(item)
    }
}
