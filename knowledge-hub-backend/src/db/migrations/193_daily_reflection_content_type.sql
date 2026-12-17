-- Migration 193: evening reflections get the system-assigned "daily-reflection" content type.
-- A reflection note's id is derived from its date (services/dailyReflection.ts dailyReflectionNoteId),
-- so match on that id rather than the editable title.
UPDATE notes n
SET content = jsonb_set(n.content::jsonb, '{contentType}', '"daily-reflection"')::text, revision = n.revision + 1
FROM (
  SELECT encode(set_byte(set_byte(h.digest, 6, (get_byte(h.digest, 6) & 15) | 80),
                         8, (get_byte(h.digest, 8) & 63) | 128), 'hex')::uuid::text AS reflection_id
  FROM generate_series(DATE '2024-01-01', CURRENT_DATE + 7, INTERVAL '1 day') AS d(day)
  CROSS JOIN LATERAL (
    SELECT substring(sha256(convert_to('athena-daily-reflection:' || to_char(d.day, 'YYYY-MM-DD'), 'UTF8')) FROM 1 FOR 16) AS digest
  ) h
) r
WHERE n.id::text = r.reflection_id
  AND note_list_metadata(n.content)->>'contentType' IS DISTINCT FROM 'daily-reflection';
