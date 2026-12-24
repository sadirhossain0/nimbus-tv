//! What Nimbus TV adds to the engine all Nimbus apps share (nimbus/native/core): videos become movies and shows here.
//!
//! The web app's rules (src/*.ts) decide what a title is called and which id it has. Watch progress, My List and kids'
//! choices are kept under those ids, so this gives exactly the same answers: tests/same.rs compares them.
#![recursion_limit = "256"]
pub mod adding;
pub mod finds;
pub mod from;
pub mod app;
pub mod backup;
pub mod carry;
#[cfg(feature = "demo")]
pub mod demo;
pub mod downloads;
pub mod ffi;
pub mod filing;
pub mod find;
pub mod info;
#[cfg(feature = "jni")]
mod jni_bridge;
pub mod js;
pub mod copies;
pub mod keys;
pub mod library;
pub mod lists;
pub mod mkv;
pub mod names;
pub mod opensubs;
pub mod pages;
pub mod party;
pub mod plain;
pub mod people;
pub mod remote;
pub mod shares;
pub mod skips;
pub mod sort;
mod captions;
pub mod sound;
#[cfg(target_os = "macos")]
mod tap;
pub mod store;
pub mod tmdb;
pub mod trakt;
pub mod upkeep;
pub mod uploads;
pub mod versions;
pub mod watching;
pub mod within;
