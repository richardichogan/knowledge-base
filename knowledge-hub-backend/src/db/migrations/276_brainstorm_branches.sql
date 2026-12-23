-- Preserve the editor's breadth-first hierarchy, including reverse-directed
-- relationships. All other edges are cross-links. No card positions change.
ALTER TABLE canvas_nodes ADD COLUMN topic_order integer, ADD COLUMN branch jsonb;
WITH ranked AS (
  SELECT id, row_number() OVER (PARTITION BY canvas_id ORDER BY created_at, id) AS ordinal
  FROM canvas_nodes
)
UPDATE canvas_nodes n SET topic_order = ranked.ordinal FROM ranked WHERE n.id = ranked.id;
ALTER TABLE canvas_nodes ALTER COLUMN topic_order SET NOT NULL,
  ADD CONSTRAINT canvas_topic_order UNIQUE (canvas_id, topic_order) DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE canvas_edges ADD COLUMN branch_child_id uuid
  CHECK (branch_child_id IN (source_id, target_id));
CREATE UNIQUE INDEX canvas_one_branch_parent ON canvas_edges (branch_child_id)
  WHERE branch_child_id IS NOT NULL;

DO $$
DECLARE
  root record;
  link record;
  queue uuid[];
  cursor_index integer;
  current_node uuid;
BEGIN
  FOR root IN
    SELECT DISTINCT ON (n.canvas_id) n.canvas_id, n.id
    FROM canvas_nodes n JOIN canvases c ON c.id = n.canvas_id
    WHERE c.canvas_type = 'brainstorm'
    ORDER BY n.canvas_id, n.created_at, n.id
  LOOP
    queue := ARRAY[root.id];
    cursor_index := 1;
    WHILE cursor_index <= cardinality(queue) LOOP
      current_node := queue[cursor_index];
      cursor_index := cursor_index + 1;
      FOR link IN
        SELECT id, CASE WHEN source_id = current_node THEN target_id ELSE source_id END AS child
        FROM canvas_edges WHERE canvas_id = root.canvas_id AND current_node IN (source_id, target_id)
        ORDER BY created_at, id
      LOOP
        IF NOT link.child = ANY(queue) THEN
          UPDATE canvas_edges SET branch_child_id = link.child WHERE id = link.id;
          queue := array_append(queue, link.child);
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;
END $$;
