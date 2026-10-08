//! Code execution.
//!
//! One Tauri command used to hold all of this: language dispatch, chain
//! walking, process spawning, and output persistence, in 600 lines. It is split
//! here so each concern can be tested on its own, and so a second engine can
//! sit alongside the first.

pub mod chain;
pub mod kernel;
pub mod languages;
pub mod sandbox;
pub mod script;
pub mod trust;
