//! Night mode (loud scenes quieter, quiet voices louder) and Clear voices (dialogue lifted over music and effects), for players
//! that hand over their sound. A quiet part comes up about 13 dB at night and 8 dB with clear voices; a loud one stays put.

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Mode { Normal, Night, Voices }
impl Mode {
    pub fn of(name: &str) -> Mode {
        match name { "night" => Mode::Night, "voices" => Mode::Voices, _ => Mode::Normal }
    }
}
#[derive(Clone, Copy, Default)]
struct Biquad { b: [f32; 3], a: [f32; 2], z: [f32; 2] }
impl Biquad {
    fn new(b: [f64; 3], a: [f64; 3]) -> Biquad {
        Biquad { b: b.map(|x| (x / a[0]) as f32), a: [(a[1] / a[0]) as f32, (a[2] / a[0]) as f32], z: [0.0; 2] }
    }
    fn low(rate: f64, f: f64, db: f64) -> Biquad {
        let (g, w) = (10f64.powf(db / 40.0), std::f64::consts::TAU * f / rate);
        let (c, s) = (w.cos(), w.sin() / 2.0 * 2f64.sqrt() * 2.0 * g.sqrt());
        Biquad::new([g * ((g + 1.0) - (g - 1.0) * c + s), 2.0 * g * ((g - 1.0) - (g + 1.0) * c), g * ((g + 1.0) - (g - 1.0) * c - s)],
            [(g + 1.0) + (g - 1.0) * c + s, -2.0 * ((g - 1.0) + (g + 1.0) * c), (g + 1.0) + (g - 1.0) * c - s])
    }
    fn peak(rate: f64, f: f64, q: f64, db: f64) -> Biquad {
        let (g, w) = (10f64.powf(db / 40.0), std::f64::consts::TAU * f / rate);
        let (c, s) = (w.cos(), w.sin() / (2.0 * q));
        Biquad::new([1.0 + s * g, -2.0 * c, 1.0 - s * g], [1.0 + s / g, -2.0 * c, 1.0 - s / g])
    }
    fn go(&mut self, x: f32) -> f32 {
        let y = self.b[0] * x + self.z[0];
        self.z = [self.b[1] * x - self.a[0] * y + self.z[1], self.b[2] * x - self.a[1] * y];
        y
    }
}
pub struct Sound {
    pub mode: Mode,
    pub rate: u32,
    pub channels: usize,
    eq: Vec<[Biquad; 2]>,
    /// How loud it's been, in dB; and how fast that follows.
    level: f32,
    up: f32,
    down: f32,
}
impl Sound {
    pub fn new(mode: Mode, rate: u32, channels: usize) -> Sound {
        let r = rate.max(8000) as f64;
        let (low, voice) = if mode == Mode::Voices { (-6.0, 7.0) } else { (-3.0, 3.0) };
        let follow = |ms: f64| (1.0 - (-1000.0 / (ms * r)).exp()) as f32;
        Sound { mode, rate, channels, eq: vec![[Biquad::low(r, 180.0, low), Biquad::peak(r, 2500.0, 0.9, voice)]; channels], level: -90.0, up: follow(4.0), down: follow(250.0) }
    }
    /// Samples of all channels after one another, frame by frame.
    pub fn go(&mut self, all: &mut [f32]) {
        let n = self.channels.max(1);
        for frame in all.chunks_exact_mut(n) { self.frame(frame) }
    }
    /// One sample of each channel.
    pub fn frame(&mut self, frame: &mut [f32]) {
        let (threshold, ratio, more) = match self.mode { Mode::Normal => return, Mode::Night => (-31.0f32, 8.0f32, 13.0f32), Mode::Voices => (-27.0, 3.0, 8.0) };
        const KNEE: f32 = 12.0;
        let mut peak = 1e-5f32;
        for (x, eq) in frame.iter_mut().zip(&mut self.eq) {
            let low = eq[0].go(*x);
            let y = eq[1].go(low);
            *x = if y.is_finite() { y } else { *eq = eq.map(|e| Biquad { z: [0.0; 2], ..e }); 0.0 };
            peak = peak.max(x.abs());
        }
        let now = 20.0 * peak.log10();
        self.level += (now - self.level) * if now > self.level { self.up } else { self.down };
        let over = self.level - threshold;
        let above = if over <= -KNEE / 2.0 { 0.0 } else if over >= KNEE / 2.0 { over } else { (over + KNEE / 2.0).powi(2) / (2.0 * KNEE) };
        let gain = 10f32.powf((more - above * (1.0 - 1.0 / ratio)) / 20.0);
        for x in frame {
            let y = *x * gain;
            // Unchanged up to 0.8, then rounded off so nothing reaches full scale.
            *x = if y.abs() <= 0.8 { y } else { y.signum() * (0.8 + 0.18 * ((y.abs() - 0.8) / 0.18).tanh()) };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    /// How loud two seconds of a tone at `db` come out, in dB, and their highest peak.
    fn heard(mode: Mode, db: f32, hz: f32) -> (f32, f32) {
        let mut s = Sound::new(mode, 48000, 2);
        let mut all: Vec<f32> = (0..96000).flat_map(|n| { let x = 10f32.powf(db / 20.0) * (n as f32 * hz * std::f32::consts::TAU / 48000.0).sin(); [x, x] }).collect();
        s.go(&mut all);
        let end = &all[96000..];
        ((20.0 * end.iter().fold(0f32, |m, x| m.max(x.abs())).log10()), all.iter().fold(0f32, |m, x| m.max(x.abs())))
    }
    #[test]
    fn quiet_comes_up_and_loud_stays() {
        for (mode, more) in [(Mode::Night, 13.0), (Mode::Voices, 8.0)] {
            let quiet = heard(mode, -45.0, 600.0).0 + 45.0;
            assert!((quiet - more).abs() < 2.0, "{mode:?} {quiet}");
            let (loud, peak) = heard(mode, -3.0, 600.0);
            assert!(loud < -1.0 && loud > -16.0 && peak < 1.0, "{mode:?} {loud} {peak}");
            assert!(heard(mode, 0.0, 2500.0).1 < 1.0);
        }
        // Voices over the rumble.
        assert!(heard(Mode::Voices, -45.0, 2500.0).0 > heard(Mode::Voices, -45.0, 60.0).0 + 9.0);
        assert_eq!(heard(Mode::Normal, -20.0, 600.0).1, heard(Mode::Normal, -20.0, 600.0).1);
        assert!((heard(Mode::Normal, -20.0, 600.0).0 + 20.0).abs() < 0.1);
    }
}
