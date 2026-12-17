-- 141_project_clients_offerings.sql
-- Projects can now be opportunities or offerings. A project or opportunity has
-- at most one client company plus any number of partners, and may "sell" or be
-- "related to" one offering. Diagrams keep one owning project and can be
-- recorded as used in others.

ALTER TABLE projects DROP CONSTRAINT IF EXISTS projects_project_type_check;
ALTER TABLE projects ADD CONSTRAINT projects_project_type_check
  CHECK (project_type IN ('project', 'opportunity', 'offering', 'bau', 'aspiration', 'exploration', 'side-project'));

ALTER TABLE company_projects ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'partner';
ALTER TABLE company_projects DROP CONSTRAINT IF EXISTS company_projects_role_check;
ALTER TABLE company_projects ADD CONSTRAINT company_projects_role_check CHECK (role IN ('client', 'partner'));
CREATE UNIQUE INDEX IF NOT EXISTS company_projects_one_client ON company_projects (project_id) WHERE role = 'client';

CREATE TABLE IF NOT EXISTS project_offering_links (
  project_id  TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  offering_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  relation    TEXT NOT NULL CHECK (relation IN ('sells', 'related')),
  CHECK (project_id <> offering_id)
);
CREATE INDEX IF NOT EXISTS project_offering_links_offering_idx ON project_offering_links (offering_id);

CREATE TABLE IF NOT EXISTS canvas_project_uses (
  canvas_id  UUID NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  PRIMARY KEY (canvas_id, project_id)
);
CREATE INDEX IF NOT EXISTS canvas_project_uses_project_idx ON canvas_project_uses (project_id);

-- The original installation reorganised its own existing records here; that owner-specific data has been removed.
