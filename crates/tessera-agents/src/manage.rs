//! Repair and uninstall commands for an installed agent.
//!
//! An agent may have been installed by Tessera or from a terminal, with any package manager, so the commands come from
//! where its binary actually lives first: a binary inside `node_modules` was installed by npm (or pnpm, Bun, Yarn), one
//! in Homebrew's Cellar by Homebrew, one in `uv/tools` by uv, one in `pipx/venvs` by pipx. Then from the catalog's own
//! uninstall command, then from its install command when that is a package-manager command. A script installer that
//! leaves a single binary is removed by deleting that file. The user sees the exact command before it runs.
use crate::AgentDefinition;
use std::path::{Component, Path};

/// How an agent can be repaired (reinstalled) and removed. Commands are shell commands for this platform (`sh` on
/// macOS, PowerShell on Windows).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ManageCommands {
    /// What installed it, for the user: "npm", "Homebrew", "uv", "installer", "file", ...
    pub method: String,
    pub repair: Option<String>,
    pub uninstall: Option<String>,
}

/// A package manager found from a binary's real path.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Manager {
    Npm { package: String, npm: Option<String> },
    Pnpm(String),
    Bun(String),
    Yarn(String),
    Homebrew { name: String, cask: bool },
    Uv(String),
    Pipx(String),
}

fn components(path: &Path) -> Vec<String> {
    path.components()
        .filter_map(|c| match c {
            Component::Normal(part) => Some(part.to_string_lossy().into_owned()),
            _ => None,
        })
        .collect()
}

/// A package or tool name that is safe to put in a command unquoted.
fn safe_name(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with('-')
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '@' | '/' | '.' | '_' | '-' | '+'))
}

/// The package manager behind a binary, from its real (link-resolved) path. `npm_exists` says whether a file exists,
/// so the npm of the binary's own Node version (nvm keeps one per version) can be used; tests pass a stub.
fn manager_from_path(real: &Path, windows: bool, exists: &dyn Fn(&Path) -> bool) -> Option<Manager> {
    let parts = components(real);
    let lower: Vec<String> = parts.iter().map(|p| p.to_ascii_lowercase()).collect();
    let after = |name: &str| -> Option<&String> {
        let index = lower.iter().position(|p| p == name)?;
        parts.get(index + 1)
    };
    let pair = |first: &str, second: &str| -> Option<&String> {
        let index = lower.windows(2).position(|w| w[0] == first && w[1] == second)?;
        parts.get(index + 2)
    };
    if let Some(index) = lower.iter().rposition(|p| p == "node_modules") {
        let first = parts.get(index + 1)?;
        let package = if first.starts_with('@') {
            format!("{first}/{}", parts.get(index + 2)?)
        } else {
            first.clone()
        };
        if !safe_name(&package) {
            return None;
        }
        if lower.iter().any(|p| p.contains("pnpm")) {
            return Some(Manager::Pnpm(package));
        }
        if lower.iter().any(|p| p == ".bun") {
            return Some(Manager::Bun(package));
        }
        if lower.iter().any(|p| p == ".yarn" || p == "yarn") {
            return Some(Manager::Yarn(package));
        }
        // `<prefix>/lib/node_modules/<package>` on macOS: use `<prefix>/bin/npm`, the npm of that Node version.
        let first_modules = lower.iter().position(|p| p == "node_modules")?;
        let npm = (!windows && first_modules >= 1 && lower[first_modules - 1] == "lib")
            .then(|| {
                let mut prefix = real.to_path_buf();
                for _ in 0..(parts.len() - (first_modules - 1)) {
                    prefix.pop();
                }
                prefix.join("bin").join("npm")
            })
            .filter(|npm| exists(npm))
            .map(|npm| npm.to_string_lossy().into_owned());
        return Some(Manager::Npm { package, npm });
    }
    if let Some(name) = after("cellar").filter(|n| safe_name(n)) {
        return Some(Manager::Homebrew {
            name: name.clone(),
            cask: false,
        });
    }
    if let Some(name) = after("caskroom").filter(|n| safe_name(n)) {
        return Some(Manager::Homebrew {
            name: name.clone(),
            cask: true,
        });
    }
    if let Some(name) = pair("uv", "tools").filter(|n| safe_name(n)) {
        return Some(Manager::Uv(name.clone()));
    }
    if let Some(name) = pair("pipx", "venvs").filter(|n| safe_name(n)) {
        return Some(Manager::Pipx(name.clone()));
    }
    None
}

/// Single-quotes a word for `sh` or PowerShell.
pub fn quote(word: &str, windows: bool) -> String {
    if windows {
        format!("'{}'", word.replace('\'', "''"))
    } else if word.chars().all(|c| c.is_ascii_alphanumeric() || "/._-+@:".contains(c)) {
        word.to_string()
    } else {
        format!("'{}'", word.replace('\'', r"'\''"))
    }
}

fn manager_commands(manager: &Manager, windows: bool) -> ManageCommands {
    let (method, repair, uninstall) = match manager {
        Manager::Npm { package, npm } => {
            let npm = npm
                .as_deref()
                .map_or_else(|| "npm".to_string(), |path| quote(path, windows));
            (
                "npm",
                format!("{npm} install -g {package}@latest"),
                format!("{npm} uninstall -g {package}"),
            )
        }
        Manager::Pnpm(package) => (
            "pnpm",
            format!("pnpm add -g {package}@latest"),
            format!("pnpm remove -g {package}"),
        ),
        Manager::Bun(package) => (
            "Bun",
            format!("bun add -g {package}@latest"),
            format!("bun remove -g {package}"),
        ),
        Manager::Yarn(package) => (
            "Yarn",
            format!("yarn global add {package}@latest"),
            format!("yarn global remove {package}"),
        ),
        Manager::Homebrew { name, cask } => {
            let cask = if *cask { "--cask " } else { "" };
            (
                "Homebrew",
                format!("brew reinstall {cask}{name}"),
                format!("brew uninstall {cask}{name}"),
            )
        }
        Manager::Uv(name) => (
            "uv",
            format!("uv tool install --reinstall {name}"),
            format!("uv tool uninstall {name}"),
        ),
        Manager::Pipx(name) => (
            "pipx",
            format!("pipx reinstall {name}"),
            format!("pipx uninstall {name}"),
        ),
    };
    ManageCommands {
        method: method.into(),
        repair: Some(repair),
        uninstall: Some(uninstall),
    }
}

/// The package-manager uninstall that undoes a simple install command (`npm install -g x`, `brew install x`, ...), or
/// None for anything else (a script installer, a chain the reverse of which is not clear).
pub fn uninstall_from_install(install: &str) -> Option<String> {
    // `brew tap a/b && brew install x`: the last step is the install.
    let last = install.rsplit("&&").next()?.trim();
    let words: Vec<&str> = last.split_whitespace().collect();
    let names: Vec<&str> = words.iter().copied().filter(|w| !w.starts_with('-')).collect();
    let rest = |skip: usize| -> Option<String> {
        let packages: Vec<String> = names
            .iter()
            .skip(skip)
            .map(|name| strip_version(name).to_string())
            .collect();
        (!packages.is_empty() && packages.iter().all(|p| safe_name(p))).then(|| packages.join(" "))
    };
    let global = words.iter().any(|w| *w == "-g" || *w == "--global");
    match names.as_slice() {
        ["npm", "install" | "i", ..] if global => Some(format!("npm uninstall -g {}", rest(2)?)),
        ["pnpm", "add" | "install", ..] if global => Some(format!("pnpm remove -g {}", rest(2)?)),
        ["bun", "add" | "install", ..] if global => Some(format!("bun remove -g {}", rest(2)?)),
        ["yarn", "global", "add", ..] => Some(format!("yarn global remove {}", rest(3)?)),
        ["brew", "install", ..] => {
            let cask = if words.contains(&"--cask") { "--cask " } else { "" };
            Some(format!("brew uninstall {cask}{}", rest(2)?))
        }
        ["pipx", "install", ..] => Some(format!("pipx uninstall {}", rest(2)?)),
        ["uv", "tool", "install", ..] => Some(format!("uv tool uninstall {}", rest(3)?)),
        ["cargo", "install", ..] => Some(format!("cargo uninstall {}", rest(2)?)),
        _ => None,
    }
}

/// Whether `path` lies where the package manager of `command` installs programs.
fn fits(command: &str, path: &Path) -> bool {
    let text = path.to_string_lossy().to_ascii_lowercase().replace('\\', "/");
    let marks: &[&str] = match command.split_whitespace().next().unwrap_or("") {
        "npm" => &["/node_modules/", "/npm/"],
        "pnpm" => &["pnpm"],
        "bun" => &["/.bun/"],
        "yarn" => &["yarn"],
        "brew" => &["/homebrew/", "/cellar/", "/caskroom/"],
        "pipx" => &["pipx"],
        "uv" => &["/uv/"],
        "cargo" => &["/.cargo/"],
        _ => &[],
    };
    marks.iter().any(|mark| text.contains(mark))
}

/// `@scope/name@1.2` -> `@scope/name`, `name@latest` -> `name`.
fn strip_version(name: &str) -> &str {
    let start = usize::from(name.starts_with('@'));
    match name[start..].find('@') {
        Some(at) => &name[..start + at],
        None => name,
    }
}

/// Removes one file: the fallback for a script installer that leaves a single binary.
fn remove_file_command(path: &Path, windows: bool) -> String {
    let text = path.to_string_lossy();
    if windows {
        format!("Remove-Item -Force -LiteralPath {}", quote(&text, true))
    } else {
        format!("rm -f {}", quote(&text, false))
    }
}

/// Repair and uninstall commands for an agent whose binary was found at `binary` (as found, links not resolved: the
/// file an uninstall may delete) and resolves to `real` (where the package manager is read from). Pure; `exists` checks
/// a file (stubbed in tests).
pub fn manage_commands_in(
    def: &AgentDefinition,
    binary: Option<&Path>,
    real: Option<&Path>,
    windows: bool,
    exists: &dyn Fn(&Path) -> bool,
) -> ManageCommands {
    let install = def.install_command_for(windows).map(str::to_string);
    if let Some(manager) = real
        .or(binary)
        .and_then(|path| manager_from_path(path, windows, exists))
    {
        let mut commands = manager_commands(&manager, windows);
        // An npm catalog entry may need install flags (`--allow-scripts`) or have to remove a legacy package as well as
        // the current one: its explicit commands win for an npm install. Another manager's copy keeps its own commands.
        if matches!(manager, Manager::Npm { .. })
            && install.as_deref().is_some_and(|command| command.starts_with("npm "))
            && let Some(own_uninstall) = def.uninstall_command_for(windows)
        {
            commands.repair = install;
            commands.uninstall = Some(own_uninstall.to_string());
        }
        return commands;
    }
    if let Some(own) = def.uninstall_command_for(windows) {
        return ManageCommands {
            method: "installer".into(),
            repair: install,
            uninstall: Some(own.to_string()),
        };
    }
    // The reverse of the catalog's install command only when the binary sits where that package manager puts it (an npm
    // shim in `%APPDATA%\npm` on Windows): an agent installed another way (Codex's standalone installer where the
    // catalog says npm) would get a command that removes nothing.
    if let Some(uninstall) = install
        .as_deref()
        .and_then(uninstall_from_install)
        .filter(|uninstall| binary.is_none() || [binary, real].into_iter().flatten().any(|p| fits(uninstall, p)))
    {
        let repair = install.map(|command| command.replace("brew install", "brew reinstall"));
        return ManageCommands {
            method: "installer".into(),
            repair,
            uninstall: Some(uninstall),
        };
    }
    ManageCommands {
        method: if binary.is_some() { "file" } else { "installer" }.into(),
        repair: install,
        uninstall: binary.map(|path| remove_file_command(path, windows)),
    }
}

/// [`manage_commands_in`] for a binary on this computer, found at `binary` (unresolved, see
/// `detection::locate_wide`): resolves its links and checks files for real.
pub fn manage_commands(def: &AgentDefinition, binary: Option<&Path>) -> ManageCommands {
    let real = binary
        .and_then(|path| std::fs::canonicalize(path).ok())
        .map(crate::detection::plain_path);
    manage_commands_in(def, binary, real.as_deref(), cfg!(windows), &|path| path.is_file())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn def(install: &str) -> AgentDefinition {
        let text = format!(
            "id = \"x\"\nname = \"X\"\nbinaries = [\"x\"]\nversion-cmd = [\"x\", \"--version\"]\nprompt-mode = \"type\"\n\
             hooks = \"none\"\ninstall-url = \"https://x\"\ndocs-url = \"https://x\"\nicon = \"bot\"\n\
             install-command = {install:?}\n"
        );
        toml::from_str(&text).unwrap()
    }
    fn no_file(_: &Path) -> bool {
        false
    }

    /// The `<prefix>/bin/npm` layout exists on macOS only; on Windows `Path::join` would write it with `\`.
    #[cfg(not(windows))]
    #[test]
    fn npm_under_nvm_uses_that_versions_npm() {
        let real = PathBuf::from("/Users/a/.nvm/versions/node/v22.1.0/lib/node_modules/@ampcode/cli/bin/amp");
        let link = PathBuf::from("/Users/a/.nvm/versions/node/v22.1.0/bin/amp");
        let commands = manage_commands_in(&def(""), Some(&link), Some(&real), false, &|p| {
            p == Path::new("/Users/a/.nvm/versions/node/v22.1.0/bin/npm")
        });
        assert_eq!(commands.method, "npm");
        assert_eq!(
            commands.uninstall.as_deref(),
            Some("/Users/a/.nvm/versions/node/v22.1.0/bin/npm uninstall -g @ampcode/cli")
        );
        assert_eq!(
            commands.repair.as_deref(),
            Some("/Users/a/.nvm/versions/node/v22.1.0/bin/npm install -g @ampcode/cli@latest")
        );
    }

    #[test]
    fn npm_without_its_own_npm_and_other_node_managers() {
        let real = PathBuf::from("/opt/homebrew/lib/node_modules/opencode-ai/bin/opencode");
        let c = manage_commands_in(&def(""), Some(&real), Some(&real), false, &no_file);
        assert_eq!(c.uninstall.as_deref(), Some("npm uninstall -g opencode-ai"));
        let pnpm =
            PathBuf::from("/Users/a/Library/pnpm/global/5/.pnpm/opencode-ai@1.2.0/node_modules/opencode-ai/bin/x");
        let c = manage_commands_in(&def(""), Some(&pnpm), Some(&pnpm), false, &no_file);
        assert_eq!(
            (c.method.as_str(), c.uninstall.as_deref()),
            ("pnpm", Some("pnpm remove -g opencode-ai"))
        );
        let bun = PathBuf::from("/Users/a/.bun/install/global/node_modules/@qwen-code/qwen-code/cli.js");
        let c = manage_commands_in(&def(""), Some(&bun), Some(&bun), false, &no_file);
        assert_eq!(c.uninstall.as_deref(), Some("bun remove -g @qwen-code/qwen-code"));
        assert_eq!(c.repair.as_deref(), Some("bun add -g @qwen-code/qwen-code@latest"));
    }

    #[test]
    fn explicit_repair_and_uninstall_override_inferred_npm_commands() {
        let mut opencode = def("npm install -g @opencode/cli");
        opencode.install_command_windows =
            "npm uninstall -g opencode-ai; npm install -g --allow-scripts=@opencode/cli @opencode/cli".into();
        opencode.uninstall_command_windows = "npm uninstall -g opencode-ai @opencode/cli".into();
        let path = PathBuf::from("/Users/a/AppData/Roaming/npm/node_modules/opencode-ai/bin/opencode.exe");
        let commands = manage_commands_in(&opencode, Some(&path), Some(&path), true, &no_file);

        assert_eq!(commands.method, "npm");
        assert_eq!(
            commands.repair.as_deref(),
            Some("npm uninstall -g opencode-ai; npm install -g --allow-scripts=@opencode/cli @opencode/cli")
        );
        assert_eq!(
            commands.uninstall.as_deref(),
            Some("npm uninstall -g opencode-ai @opencode/cli")
        );

        let bun = PathBuf::from("/Users/a/.bun/install/global/node_modules/opencode-ai/bin/opencode.exe");
        let commands = manage_commands_in(&opencode, Some(&bun), Some(&bun), true, &no_file);
        assert_eq!(commands.uninstall.as_deref(), Some("bun remove -g opencode-ai"));
    }

    #[test]
    fn homebrew_uv_and_pipx() {
        let brew = PathBuf::from("/opt/homebrew/Cellar/acli/1.3.39/bin/acli");
        let c = manage_commands_in(&def(""), Some(&brew), Some(&brew), false, &no_file);
        assert_eq!(c.method, "Homebrew");
        assert_eq!(c.uninstall.as_deref(), Some("brew uninstall acli"));
        assert_eq!(c.repair.as_deref(), Some("brew reinstall acli"));
        let cask = PathBuf::from("/opt/homebrew/Caskroom/codex/0.1/codex");
        let c = manage_commands_in(&def(""), Some(&cask), Some(&cask), false, &no_file);
        assert_eq!(c.uninstall.as_deref(), Some("brew uninstall --cask codex"));
        let uv = PathBuf::from("/Users/a/.local/share/uv/tools/aider-chat/bin/aider");
        let c = manage_commands_in(&def(""), Some(&uv), Some(&uv), false, &no_file);
        assert_eq!(c.uninstall.as_deref(), Some("uv tool uninstall aider-chat"));
        let pipx = PathBuf::from("/Users/a/.local/pipx/venvs/aider-chat/bin/aider");
        let c = manage_commands_in(&def(""), Some(&pipx), Some(&pipx), false, &no_file);
        assert_eq!(c.repair.as_deref(), Some("pipx reinstall aider-chat"));
    }

    #[test]
    fn the_catalogs_own_uninstall_comes_before_the_install_command() {
        let mut claude = def("curl -fsSL https://example.com/install.sh | bash");
        claude.uninstall_command = "rm -f ~/.local/bin/claude && rm -rf ~/.local/share/claude".into();
        let real = PathBuf::from("/Users/a/.local/share/claude/versions/2.1.0");
        let link = PathBuf::from("/Users/a/.local/bin/claude");
        let c = manage_commands_in(&claude, Some(&link), Some(&real), false, &no_file);
        assert_eq!(c.method, "installer");
        assert_eq!(c.uninstall.as_deref(), Some(claude.uninstall_command.as_str()));
        assert_eq!(
            c.repair.as_deref(),
            Some("curl -fsSL https://example.com/install.sh | bash")
        );
    }

    #[test]
    fn falls_back_to_the_reverse_of_the_install_command_then_to_the_file() {
        let link = PathBuf::from("/opt/homebrew/bin/acli");
        let rovo = def("brew tap atlassian/homebrew-acli && brew install acli");
        let c = manage_commands_in(&rovo, Some(&link), Some(&link), false, &no_file);
        assert_eq!(c.uninstall.as_deref(), Some("brew uninstall acli"));
        assert_eq!(
            c.repair.as_deref(),
            Some("brew tap atlassian/homebrew-acli && brew reinstall acli")
        );
        let script = def("curl -fsSL https://example.com/cli.sh | bash");
        let path = PathBuf::from("/Users/a/.grok/bin/grok tool");
        let c = manage_commands_in(&script, Some(&path), Some(&path), false, &no_file);
        assert_eq!(c.method, "file");
        assert_eq!(c.uninstall.as_deref(), Some("rm -f '/Users/a/.grok/bin/grok tool'"));
        assert_eq!(
            c.repair.as_deref(),
            Some("curl -fsSL https://example.com/cli.sh | bash")
        );
        let c = manage_commands_in(
            &script,
            Some(Path::new(r"C:\Users\a\.grok\bin\grok.exe")),
            None,
            true,
            &no_file,
        );
        assert_eq!(
            c.uninstall.as_deref(),
            Some(r"Remove-Item -Force -LiteralPath 'C:\Users\a\.grok\bin\grok.exe'")
        );
        // A script installer does not run in PowerShell: no repair command there.
        assert_eq!(c.repair, None);
    }

    #[test]
    fn never_the_install_commands_reverse_for_an_agent_installed_another_way_nor_the_link_target() {
        // Codex from its standalone installer, where the catalog says npm: remove the link, not npm.
        let codex = def("npm install -g @openai/codex");
        let link = PathBuf::from("/Users/a/.local/bin/codex");
        let real = PathBuf::from("/Users/a/.codex/packages/standalone/releases/0.1/bin/codex");
        let c = manage_commands_in(&codex, Some(&link), Some(&real), false, &no_file);
        assert_eq!(c.method, "file");
        assert_eq!(c.uninstall.as_deref(), Some("rm -f /Users/a/.local/bin/codex"));
        // An npm shim on Windows has no node_modules in its path: the reverse of the install fits there.
        let shim = PathBuf::from(r"C:/Users/a/AppData/Roaming/npm/codex.cmd");
        let c = manage_commands_in(&codex, Some(&shim), Some(&shim), true, &no_file);
        assert_eq!(c.uninstall.as_deref(), Some("npm uninstall -g @openai/codex"));
    }

    #[test]
    fn reverses_simple_installs_only() {
        assert_eq!(
            uninstall_from_install("npm install -g @openai/codex").as_deref(),
            Some("npm uninstall -g @openai/codex")
        );
        assert_eq!(
            uninstall_from_install("npm i -g cline@latest").as_deref(),
            Some("npm uninstall -g cline")
        );
        assert_eq!(
            uninstall_from_install("uv tool install mistral-vibe").as_deref(),
            Some("uv tool uninstall mistral-vibe")
        );
        assert_eq!(uninstall_from_install("npm install codex"), None);
        assert_eq!(uninstall_from_install("curl -fsSL https://x | bash"), None);
        assert_eq!(
            uninstall_from_install("python3 -m pip install aider-install && aider-install"),
            None
        );
        assert_eq!(uninstall_from_install("npm install -g $(evil)"), None);
    }

    #[test]
    fn quoting() {
        assert_eq!(quote("/a/b", false), "/a/b");
        assert_eq!(quote("/a b/it's", false), r"'/a b/it'\''s'");
        assert_eq!(quote(r"C:\it's", true), r"'C:\it''s'");
    }
}
