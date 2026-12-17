// PostgreSQL renders UUIDs in lowercase; other text must remain a non-match.
export const CANONICAL_UUID_PARAM_SQL = `CASE
  WHEN $1 ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN $1::uuid
END`;
