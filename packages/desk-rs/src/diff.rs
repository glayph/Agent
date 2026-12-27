use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};

/// Lightweight 160x90 grayscale macroblock frame differ.
/// Runs locally in Rust so unchanged desktops send 0 tokens to cloud/local models.
pub struct FrameDiffer {
    prev_thumb: Option<Vec<u8>>,
    width: usize,
    height: usize,
}

impl FrameDiffer {
    pub fn new(width: usize, height: usize) -> Self {
        Self {
            prev_thumb: None,
            width,
            height,
        }
    }

    /// Downsample RGBA buffer to a grayscale thumbnail, mask bottom-right clock/tray
    /// noise region, compute diff fraction (0..1) and deterministic hash.
    pub fn compare_rgba(&mut self, rgba: &[u8], src_w: u32, src_h: u32) -> (f32, String) {
        let mut thumb = vec![0u8; self.width * self.height];
        let mut hasher = DefaultHasher::new();

        let sw = src_w.max(1) as usize;
        let sh = src_h.max(1) as usize;

        for y in 0..self.height {
            let sy = (y * sh) / self.height;
            for x in 0..self.width {
                let sx = (x * sw) / self.width;
                let idx = (sy * sw + sx) * 4;
                if idx + 2 < rgba.len() {
                    let r = rgba[idx] as u32;
                    let g = rgba[idx + 1] as u32;
                    let b = rgba[idx + 2] as u32;
                    let luma = ((r * 77 + g * 150 + b * 29) >> 8) as u8;
                    thumb[y * self.width + x] = luma;
                }
            }
        }

        thumb.hash(&mut hasher);
        let hash = format!("{:016x}", hasher.finish());

        let diff_score = if let Some(prev) = &self.prev_thumb {
            let mut changed = 0usize;
            let mut total = 0usize;
            for y in 0..self.height {
                for x in 0..self.width {
                    // Ignore volatile bottom-right clock/tray corner (~12% width, ~7% height)
                    let in_clock_mask = y > (self.height * 93) / 100 && x > (self.width * 88) / 100;
                    if in_clock_mask {
                        continue;
                    }
                    total += 1;
                    let delta = (thumb[y * self.width + x] as i16 - prev[y * self.width + x] as i16).abs();
                    if delta > 12 {
                        changed += 1;
                    }
                }
            }
            if total == 0 {
                0.0
            } else {
                changed as f32 / total as f32
            }
        } else {
            1.0
        };

        self.prev_thumb = Some(thumb);
        (diff_score, hash)
    }
}
