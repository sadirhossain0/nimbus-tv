//! What Nimbus TV adds to the engine all Nimbus apps share (nimbus/native/core): videos become movies and shows here.
//!
//! The web app's rules (src/*.ts) decide what a title is called and which id it has. Watch progress, My List and kids'
//! choices are kept under those ids, so this gives exactly the same answers: tests/same.rs compares them.
pub mod find;
pub mod info;
pub mod js;
pub mod library;
pub mod lists;
pub mod names;
pub mod people;
pub mod sort;
pub mod store;
pub mod tmdb;
pub mod versions;
