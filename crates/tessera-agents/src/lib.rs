//! Data-driven agent catalog, discovery and launch construction.
pub mod definition;
pub use definition::*;
pub mod ask;
pub mod command;
pub mod detection;
pub mod manage;
pub use command::{CommandLine, LaunchProfile, command_line};
pub use detection::{Detection, Detector};
pub use manage::{ManageCommands, manage_commands};
pub mod hooks;
pub mod status;
pub mod transcripts;
pub mod usage;
pub use usage::{Usage, UsageTracker};

pub mod mcp_config;

pub mod mcp_probe;
