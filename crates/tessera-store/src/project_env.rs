//! Environment variables a project sets for every shell and agent of its tasks (M14.16, migration 0019).
use std::collections::BTreeMap;

use rusqlite::{OptionalExtension, params};

use crate::{Store, StoreError};

/// A variable name a shell accepts: a letter or `_`, then letters, digits and `_`.
pub fn valid_name(name: &str) -> bool {
    let mut chars = name.chars();
    chars.next().is_some_and(|c| c.is_ascii_alphabetic() || c == '_')
        && chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
}

impl Store {
    /// The project's variables, by name.
    pub fn project_env(&self, project_id: &str) -> Result<BTreeMap<String, String>, StoreError> {
        let json: Option<String> = self
            .conn
            .query_row(
                "SELECT vars FROM project_env WHERE project_id=?1",
                [project_id],
                |row| row.get(0),
            )
            .optional()?;
        Ok(json
            .and_then(|json| serde_json::from_str(&json).ok())
            .unwrap_or_default())
    }

    /// Replaces the project's variables; names that are not valid are left out. An empty set removes the row.
    pub fn project_env_set(&self, project_id: &str, vars: &BTreeMap<String, String>) -> Result<(), StoreError> {
        let vars: BTreeMap<&String, &String> = vars
            .iter()
            .filter(|(name, value)| valid_name(name) && !value.contains('\0'))
            .collect();
        if vars.is_empty() {
            self.conn
                .execute("DELETE FROM project_env WHERE project_id=?1", [project_id])?;
            return Ok(());
        }
        let json = serde_json::to_string(&vars).unwrap_or_else(|_| "{}".into());
        self.conn.execute(
            "INSERT INTO project_env(project_id, vars) VALUES(?1, ?2)
             ON CONFLICT(project_id) DO UPDATE SET vars=?2",
            params![project_id, json],
        )?;
        Ok(())
    }

    /// The variables of the project a task belongs to (empty for an unknown task).
    pub fn task_project_env(&self, task_id: &str) -> Result<BTreeMap<String, String>, StoreError> {
        let project: Option<String> = self
            .conn
            .query_row("SELECT project_id FROM tasks WHERE id=?1", [task_id], |row| row.get(0))
            .optional()?
            .flatten();
        match project {
            Some(project) => self.project_env(&project),
            None => Ok(BTreeMap::new()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_follow_shell_rules() {
        assert!(valid_name("API_URL"));
        assert!(valid_name("_x1"));
        assert!(!valid_name("1X"));
        assert!(!valid_name("A-B"));
        assert!(!valid_name(""));
    }

    #[test]
    fn sets_reads_and_clears_a_project_env() {
        let tmp = tempfile::tempdir().unwrap();
        let store = Store::open(&crate::DataDirs::from_root(tmp.path())).unwrap();
        store
            .conn
            .execute(
                "INSERT INTO projects(id, name, path, default_branch) VALUES('p1', 'web', '/w', 'main')",
                [],
            )
            .unwrap();
        store
            .conn
            .execute(
                "INSERT INTO tasks(id, project_id, name, slug, branch, base_branch, state) VALUES('t1', 'p1', 'T', 't', 'b', 'main', 'active')",
                [],
            )
            .unwrap();
        let vars = BTreeMap::from([
            ("API_URL".to_owned(), "http://localhost:4000".to_owned()),
            ("bad-name".to_owned(), "x".to_owned()),
        ]);
        store.project_env_set("p1", &vars).unwrap();
        let read = store.project_env("p1").unwrap();
        assert_eq!(read.len(), 1);
        assert_eq!(read["API_URL"], "http://localhost:4000");
        assert_eq!(store.task_project_env("t1").unwrap(), read);
        assert!(store.task_project_env("nope").unwrap().is_empty());
        store.project_env_set("p1", &BTreeMap::new()).unwrap();
        assert!(store.project_env("p1").unwrap().is_empty());
    }
}
