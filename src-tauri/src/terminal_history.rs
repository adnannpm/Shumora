use std::collections::VecDeque;

pub(crate) struct History {
    chunks: VecDeque<(String, usize)>,
    units: usize,
    limit: usize,
}

impl History {
    pub(crate) fn new(limit: usize) -> Self {
        Self {
            chunks: VecDeque::new(),
            units: 0,
            limit,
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
            let excess = self.units - self.limit;
            let (head, size) = self.chunks.front_mut().expect("history has content");
            if excess >= *size {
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
                head.drain(..bytes);
                *size -= removed;
                self.units -= removed;
            }
        }
    }

    pub(crate) fn text(&self) -> String {
        self.chunks.iter().map(|(text, _)| text.as_str()).collect()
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
