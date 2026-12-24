//! The sound of a film on its way out of a Mac's own player (an MTAudioProcessingTap): sound.rs works on it there.
use crate::sound::{Mode, Sound};
use std::ffi::{c_char, c_void, CStr};

type Tap = *const c_void;
/// CoreMedia's structures are packed to 4 bytes.
#[repr(C, packed(4))]
struct Callbacks {
    version: i32,
    client: *mut c_void,
    init: extern "C" fn(Tap, *mut c_void, *mut *mut c_void),
    finalize: extern "C" fn(Tap),
    prepare: extern "C" fn(Tap, isize, *const Format),
    unprepare: extern "C" fn(Tap),
    process: extern "C" fn(Tap, isize, u32, *mut Buffers, *mut isize, *mut u32),
}
/// AudioStreamBasicDescription.
#[repr(C)]
struct Format { rate: f64, id: u32, flags: u32, packet: u32, frames: u32, frame: u32, channels: u32, bits: u32, unused: u32 }
#[repr(C)]
struct Buffer { channels: u32, bytes: u32, data: *mut c_void }
/// AudioBufferList: as many as `n` says.
#[repr(C)]
struct Buffers { n: u32, first: [Buffer; 1] }

#[link(name = "MediaToolbox", kind = "framework")]
extern "C" {
    fn MTAudioProcessingTapCreate(allocator: *const c_void, callbacks: *const Callbacks, flags: u32, out: *mut Tap) -> i32;
    fn MTAudioProcessingTapGetStorage(tap: Tap) -> *mut c_void;
    fn MTAudioProcessingTapGetSourceAudio(tap: Tap, frames: isize, buffers: *mut Buffers, flags: *mut u32, range: *mut c_void, got: *mut isize) -> i32;
}
/// Most channels a film has.
const MOST: usize = 16;
struct Own { mode: Mode, sound: Option<Sound> }

extern "C" fn init(_: Tap, client: *mut c_void, storage: *mut *mut c_void) {
    unsafe { *storage = client }
}
extern "C" fn finalize(tap: Tap) {
    unsafe { drop(Box::from_raw(MTAudioProcessingTapGetStorage(tap) as *mut Own)) }
}
extern "C" fn prepare(tap: Tap, _: isize, f: *const Format) {
    let (own, f) = unsafe { (&mut *(MTAudioProcessingTapGetStorage(tap) as *mut Own), &*f) };
    // Only samples as this works with them ("lpcm", 32-bit floats). Anything else goes through unchanged.
    let fits = f.id == u32::from_be_bytes(*b"lpcm") && f.flags & 1 != 0 && f.bits == 32 && (1..=MOST).contains(&(f.channels as usize));
    own.sound = fits.then(|| Sound::new(own.mode, f.rate as u32, f.channels as usize));
}
extern "C" fn unprepare(tap: Tap) {
    unsafe { (*(MTAudioProcessingTapGetStorage(tap) as *mut Own)).sound = None }
}
extern "C" fn process(tap: Tap, frames: isize, _: u32, buffers: *mut Buffers, got: *mut isize, flags: *mut u32) {
    unsafe {
        if MTAudioProcessingTapGetSourceAudio(tap, frames, buffers, flags, std::ptr::null_mut(), got) != 0 { return }
        let Some(sound) = &mut (*(MTAudioProcessingTapGetStorage(tap) as *mut Own)).sound else { return };
        let all = std::slice::from_raw_parts(std::ptr::addr_of!((*buffers).first) as *const Buffer, (*buffers).n as usize);
        // Where each channel's samples are, and how far apart: together, or each channel on its own.
        let mut at = [(std::ptr::null_mut::<f32>(), 0usize); MOST];
        let (mut n, mut long) = (0, (*got).max(0) as usize);
        for b in all {
            let c = b.channels.max(1) as usize;
            if b.data.is_null() || n + c > MOST { return }
            long = long.min(b.bytes as usize / 4 / c);
            for i in 0..c { at[n] = ((b.data as *mut f32).add(i), c); n += 1 }
        }
        if n != sound.channels { return }
        let mut frame = [0f32; MOST];
        for i in 0..long {
            for (x, (p, step)) in frame.iter_mut().zip(&at[..n]) { *x = *p.add(i * step) }
            sound.frame(&mut frame[..n]);
            for (x, (p, step)) in frame.iter().zip(&at[..n]) { *p.add(i * step) = *x }
        }
    }
}
/// A tap for one sound track that does what `mode` ("night", "voices") says; the caller owns it. Null if there can't be one.
/// # Safety
/// `mode` must be a zero-terminated string.
#[no_mangle]
pub unsafe extern "C" fn nimbustv_tap(mode: *const c_char) -> *const c_void {
    let mode = Mode::of(CStr::from_ptr(mode).to_str().unwrap_or_default());
    let own = Box::into_raw(Box::new(Own { mode, sound: None }));
    let callbacks = Callbacks { version: 0, client: own as *mut c_void, init, finalize, prepare, unprepare, process };
    let mut tap = std::ptr::null();
    // 1: before the player's own volume.
    if MTAudioProcessingTapCreate(std::ptr::null(), &callbacks, 1, &mut tap) != 0 || tap.is_null() {
        drop(Box::from_raw(own));
        return std::ptr::null();
    }
    tap
}
