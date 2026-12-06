use base64::{
    Engine,
    engine::general_purpose::{STANDARD, STANDARD_NO_PAD},
};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Activity {
    Working,
    Waiting,
    Done,
    Error,
}

const PREFIX: &[u8] = b"\x1b]7501;";
const LIMIT: usize = 4096;

// Match the introducer incrementally. Only private status sequences are
// consumed; unrelated terminal escapes and split UTF-8 pass through intact.
#[derive(Default)]
pub(super) struct Parser {
    matched: usize,
    payload: Vec<u8>,
    invalid: bool,
    escape: bool,
}

impl Parser {
    pub(super) fn feed(
        &mut self,
        bytes: &[u8],
        output: &mut Vec<u8>,
        mut report: impl FnMut(Option<Activity>),
    ) -> bool {
        let mut queried = false;
        for &byte in bytes {
            if self.matched < PREFIX.len() {
                if byte == PREFIX[self.matched] {
                    self.matched += 1;
                } else {
                    output.extend_from_slice(&PREFIX[..self.matched]);
                    self.matched = usize::from(byte == 0x1b);
                    if self.matched == 0 {
                        output.push(byte);
                    }
                }
            } else if byte == 7 || (self.escape && byte == b'\\') {
                if !self.invalid && !(self.escape && byte == 7) {
                    if self.payload == b"?" {
                        queried = true;
                    } else if let Some(activity) = parse(&self.payload) {
                        report(activity);
                    }
                }
                self.reset();
            } else if matches!(byte, 0x18 | 0x1a) {
                self.reset();
            } else {
                if self.escape {
                    self.invalid = true;
                }
                self.escape = byte == 0x1b;
                if !self.escape {
                    if !(32..=126).contains(&byte) || self.payload.len() >= LIMIT {
                        self.invalid = true;
                    } else if !self.invalid {
                        self.payload.push(byte);
                    }
                }
            }
        }
        queried
    }

    pub(super) fn finish(&self, output: &mut Vec<u8>) {
        if self.matched < PREFIX.len() {
            output.extend_from_slice(&PREFIX[..self.matched]);
        }
    }

    fn reset(&mut self) {
        self.matched = 0;
        self.payload.clear();
        self.invalid = false;
        self.escape = false;
    }
}

fn parse(payload: &[u8]) -> Option<Option<Activity>> {
    let mut activity = None;
    let mut fields = 0u16;
    for field in std::str::from_utf8(payload).ok()?.split(':') {
        let (key, value) = field.split_once('=')?;
        if key.is_empty()
            || !key.bytes().all(|b| b.is_ascii_lowercase())
            || !value
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"_.,+/=-".contains(&b))
        {
            return None;
        }
        let Some(index) = ["state", "id", "app", "kind", "progress", "title", "msg"]
            .iter()
            .position(|&known| known == key)
        else {
            continue;
        };
        let bit = 1 << index;
        if fields & bit != 0 {
            return None;
        }
        fields |= bit;
        match key {
            "state" => {
                activity = Some(match value {
                    "working" => Some(Activity::Working),
                    "blocked" | "idle" => Some(Activity::Waiting),
                    "done" => Some(Activity::Done),
                    "error" => Some(Activity::Error),
                    "clear" => None,
                    _ => return None,
                })
            }
            // A named child record does not describe the whole terminal.
            "id" if !value.is_empty() => return None,
            "kind" if !matches!(value, "permission" | "question" | "auth") => return None,
            "progress" if !value.parse::<u8>().is_ok_and(|n| n <= 100) => return None,
            "title" | "msg" => {
                let decoded = STANDARD
                    .decode(value)
                    .or_else(|_| STANDARD_NO_PAD.decode(value))
                    .ok()?;
                if decoded.len() > (if key == "title" { 256 } else { 2048 })
                    || std::str::from_utf8(&decoded)
                        .ok()?
                        .chars()
                        .any(char::is_control)
                {
                    return None;
                }
            }
            _ => {}
        }
    }
    activity
}
