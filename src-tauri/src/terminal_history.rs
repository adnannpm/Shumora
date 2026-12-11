use std::collections::VecDeque;

pub(crate) struct History {
    chunks: VecDeque<(String, usize)>,
    units: usize,
    limit: usize,
    truncated: bool,
    start: EscapeState,
}

impl History {
    pub(crate) fn new(limit: usize) -> Self {
        Self {
            chunks: VecDeque::new(),
            units: 0,
            limit,
            truncated: false,
            start: EscapeState::Ground,
        }
    }

    pub(crate) fn push(&mut self, data: &str) {
        let units = data.encode_utf16().count();
        if units == 0 {
            return;
        }
        if let Some((last, size)) = self
            .chunks
            .back_mut()
            .filter(|(s, _)| s.len() + data.len() <= 4096)
        {
            last.push_str(data);
            *size += units;
        } else {
            self.chunks.push_back((data.to_owned(), units));
        }
        self.units += units;
        while self.units > self.limit {
            self.truncated = true;
            let excess = self.units - self.limit;
            let (head, size) = self.chunks.front_mut().expect("history has content");
            if excess >= *size {
                head.chars().for_each(|c| self.start.advance(c));
                self.units -= *size;
                self.chunks.pop_front();
            } else {
                let mut removed = 0;
                let mut bytes = 0;
                for c in head.chars() {
                    removed += c.len_utf16();
                    bytes += c.len_utf8();
                    if removed >= excess {
                        break;
                    }
                }
                head[..bytes].chars().for_each(|c| self.start.advance(c));
                head.drain(..bytes);
                *size -= removed;
                self.units -= removed;
            }
        }
    }

    pub(crate) fn text(&self) -> String {
        let mut state = self.start;
        let mut chunks = self.chunks.iter().map(|(text, _)| text.as_str());
        let mut replay = String::new();
        while state != EscapeState::Ground {
            let Some(chunk) = chunks.next() else {
                // The rest of the interrupted sequence may arrive as live output.
                return state.ignored_prefix().into();
            };
            for (offset, c) in chunk.char_indices() {
                state.advance(c);
                if state == EscapeState::Ground {
                    replay.push_str(&chunk[offset + c.len_utf8()..]);
                    break;
                }
            }
        }
        replay.extend(chunks);
        replay
    }

    pub(crate) fn is_truncated(&self) -> bool {
        self.truncated
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum EscapeState {
    Ground,
    Escape,
    EscapeIntermediate,
    Csi,
    Osc,
    ControlString,
}

impl EscapeState {
    // Track the discarded prefix so replay never starts inside a VT sequence.
    // In particular, the tail of an image command must not become visible text.
    fn advance(&mut self, c: char) {
        use EscapeState::*;
        *self = match (*self, c) {
            (_, '\x1b') => Escape,
            (_, '\x18' | '\x1a' | '\u{009c}') | (Osc, '\x07') => Ground,
            (Osc | ControlString, _) => *self,
            (_, '\u{009b}') => Csi,
            (_, '\u{009d}') => Osc,
            (_, '\u{0090}' | '\u{0098}' | '\u{009e}' | '\u{009f}') => ControlString,
            (Escape, '[') => Csi,
            (Escape, ']') => Osc,
            (Escape, 'P' | 'X' | '^' | '_') => ControlString,
            (Escape | EscapeIntermediate, ' '..='/') => EscapeIntermediate,
            (Escape | EscapeIntermediate, '0'..='~') | (Csi, '@'..='~') => Ground,
            _ => *self,
        };
    }

    fn ignored_prefix(self) -> &'static str {
        match self {
            Self::Ground => "",
            Self::Escape => "\x1b",
            Self::EscapeIntermediate => "\x1b/",
            Self::Csi => "\x1b[:",
            Self::Osc => "\x1b]99999;",
            Self::ControlString => "\x1b^",
        }
    }
}

/// Decode output split across PTY reads. Preserve incomplete UTF-8 for the next read.
pub(crate) fn decode(buffer: &mut Vec<u8>, eof: bool) -> String {
    let mut output = String::new();
    let mut start = 0;
    while start < buffer.len() {
        match std::str::from_utf8(&buffer[start..]) {
            Ok(text) => {
                output.push_str(text);
                start = buffer.len();
            }
            Err(error) => {
                let valid_end = start + error.valid_up_to();
                output.push_str(
                    std::str::from_utf8(&buffer[start..valid_end]).expect("valid UTF-8 prefix"),
                );
                start = valid_end;
                match error.error_len() {
                    Some(skip) => {
                        output.push('\u{fffd}');
                        start += skip;
                    }
                    None if eof => {
                        output.push('\u{fffd}');
                        start = buffer.len();
                    }
                    None => break,
                }
            }
        }
    }
    buffer.drain(..start);
    output
}

#[cfg(test)]
mod tests {
    use super::History;

    #[test]
    fn replay_skips_clipped_escape_payloads() {
        for (start, end) in [
            ("\x1b_G", "\x1b\\"),
            ("\x1bPq", "\x1b\\"),
            ("\x1b]1337;File=", "\x07"),
            ("\x1b[38;2;", "m"),
        ] {
            let mut history = History::new(16);
            history.push(start);
            history.push("12345678901234567890");
            history.push(end);
            history.push("visible");
            assert_eq!(history.text(), "visible");
            assert!(history.is_truncated());
        }
    }

    #[test]
    fn replay_keeps_discarding_an_open_payload_until_its_terminator() {
        let mut history = History::new(10);
        history.push("\x1b_G");
        history.push("12345678901234567890");
        assert_eq!(history.text(), "\x1b^");
        history.push("\x1b\\ok");
        assert_eq!(history.text(), "ok");
    }
}
