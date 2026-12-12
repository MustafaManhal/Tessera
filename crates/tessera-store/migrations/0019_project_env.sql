-- Environment variables a project sets for every shell and agent of its tasks (M14.16): one JSON object of names to
-- values per project. Removing the project removes them.
CREATE TABLE project_env (
    project_id TEXT PRIMARY KEY NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    vars TEXT NOT NULL DEFAULT '{}'
);
