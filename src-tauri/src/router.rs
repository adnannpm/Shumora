use crate::commit_message::{clean_message, valid_model};
use reqwest::{Client, Response, StatusCode, header::SET_COOKIE};
use serde_json::{Value, json};
use std::{sync::Mutex, time::Duration};

const ROOT: &str = "http://127.0.0.1:20128";
const JSON_LIMIT: usize = 2 * 1024 * 1024;

pub struct Router {
    client: Client,
    session: Mutex<Option<String>>,
}
impl Router {
    pub fn new() -> Result<Self, String> {
        let client = Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .no_proxy()
            .connect_timeout(Duration::from_secs(3))
            .timeout(Duration::from_secs(15))
            .build()
            .map_err(|e| e.to_string())?;
        Ok(Self {
            client,
            session: Mutex::default(),
        })
    }

    pub fn logout(&self) {
        *self.session.lock().unwrap() = None;
    }

    pub async fn login(&self, password: String) -> Result<(), String> {
        if password.is_empty() || password.encode_utf16().count() > 10_000 {
            return Err("Enter your 9router dashboard password".into());
        }
        self.logout();
        let response = self
            .client
            .post(format!("{ROOT}/api/auth/login"))
            .json(&json!({"password":password}))
            .send()
            .await
            .map_err(|_| "Could not reach 9router")?;
        match response.status() {
            StatusCode::UNAUTHORIZED => return Err("Incorrect dashboard password".into()),
            StatusCode::TOO_MANY_REQUESTS => return Err("Too many login attempts".into()),
            StatusCode::FORBIDDEN => return Err("Password login is unavailable".into()),
            status if !status.is_success() => return Err("Could not sign in to 9router".into()),
            _ => {}
        }
        let cookie = response
            .headers()
            .get_all(SET_COOKIE)
            .iter()
            .filter_map(|value| value.to_str().ok())
            .filter_map(|value| value.split(';').next()?.trim().strip_prefix("auth_token="))
            .find(|token| {
                !token.is_empty()
                    && token.len() < 8192
                    && token
                        .bytes()
                        .all(|c| c.is_ascii_graphic() && !b",;\"\\".contains(&c))
            })
            .ok_or("9router did not return a dashboard session")?;
        *self.session.lock().unwrap() = Some(format!("auth_token={cookie}"));
        Ok(())
    }

    async fn dashboard(&self, path: &'static str) -> Result<Response, String> {
        let cookie = self.session.lock().unwrap().clone();
        let mut request = self.client.get(format!("{ROOT}/api/{path}"));
        if let Some(cookie) = cookie.as_deref() {
            request = request.header("Cookie", cookie);
        }
        let response = request
            .send()
            .await
            .map_err(|_| "Could not reach 9router")?;
        if response.status() == StatusCode::UNAUTHORIZED {
            let mut current = self.session.lock().unwrap();
            if *current == cookie {
                *current = None;
            }
        }
        Ok(response)
    }

    pub async fn auth_status(&self) -> Result<Value, String> {
        let response = self.dashboard("auth/status").await?;
        let data = bounded_json(response).await?;
        Ok(
            json!({"authenticated": data["authenticated"] == true, "required": data["requireLogin"] != false}),
        )
    }

    pub async fn models(&self) -> Result<Vec<String>, String> {
        let response = self
            .client
            .get(format!("{ROOT}/v1/models"))
            .timeout(Duration::from_secs(5))
            .send()
            .await
            .map_err(|_| "9router is not running. Start your local 9router service first.")?;
        let body = bounded_json(response).await?;
        Ok(body["data"]
            .as_array()
            .ok_or("Unsupported 9router model response")?
            .iter()
            .filter_map(|item| {
                item["id"]
                    .as_str()
                    .filter(|id| valid_model(id))
                    .map(str::to_owned)
            })
            .collect())
    }

    pub async fn commit_message(&self, model: String, messages: Value) -> Result<String, String> {
        let response = self.dashboard("keys").await?;
        if matches!(
            response.status(),
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN
        ) {
            return Err("Sign in to your local 9router dashboard first.".into());
        }
        let keys = bounded_json(response).await?;
        let key = keys["keys"]
            .as_array()
            .and_then(|keys| keys.iter().find_map(|entry| entry["key"].as_str()))
            .filter(|key| {
                !key.is_empty()
                    && key.len() <= 8192
                    && key.bytes().all(|byte| byte.is_ascii_graphic())
            })
            .ok_or("Create a 9router API key first")?;
        let response = self.client.post(format!("{ROOT}/v1/chat/completions")).timeout(Duration::from_secs(90))
            .bearer_auth(key).json(&json!({"model":model,"messages":messages,"stream":false,"temperature":0.2,"max_tokens":150}))
            .send().await.map_err(|_| "Could not reach 9router")?;
        let data = bounded_json(response).await?;
        let content = &data["choices"][0]["message"]["content"];
        let text = content
            .as_str()
            .map(str::to_owned)
            .or_else(|| {
                content.as_array().map(|items| {
                    items
                        .iter()
                        .filter_map(|item| item["text"].as_str())
                        .collect::<String>()
                })
            })
            .unwrap_or_default();
        clean_message(&text)
            .ok_or_else(|| "The model returned an empty message. Try another model.".into())
    }
}

async fn bounded_json(mut response: Response) -> Result<Value, String> {
    if !response.status().is_success() {
        return Err(format!(
            "9router request failed (HTTP {})",
            response.status().as_u16()
        ));
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "Could not read the 9router response")?
    {
        if chunk.len() > JSON_LIMIT - bytes.len() {
            return Err("9router response exceeded the size limit".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&bytes).map_err(|_| "Unsupported 9router response".into())
}
