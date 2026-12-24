-- Diagram library: shapes and templates the owner saves for reuse across diagrams.
-- Each item keeps its own copy of the images it uses, so it survives the diagram it came from.
-- Exemplar-tagged diagrams are offered as templates too, read live from canvases (nothing is copied here).

CREATE TABLE IF NOT EXISTS diagram_library_items (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind        TEXT NOT NULL CHECK (kind IN ('shape', 'template')),
  name        TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  description TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 2000),
  document    JSONB NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS diagram_library_items_kind_idx ON diagram_library_items (kind, updated_at DESC);

CREATE TABLE IF NOT EXISTS diagram_library_assets (
  item_id      UUID NOT NULL REFERENCES diagram_library_items(id) ON DELETE CASCADE,
  asset_id     UUID NOT NULL,
  name         TEXT NOT NULL,
  content_type TEXT NOT NULL,
  data         BYTEA NOT NULL,
  PRIMARY KEY (item_id, asset_id)
);
