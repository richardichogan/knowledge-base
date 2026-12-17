import assert from 'node:assert/strict';
import { test } from 'node:test';
import { approvedMigrationChanges } from './release-manifest.mjs';

const schema = 'knowledge-hub-backend/src/db/schema.sql';
const previous = [
  schema,
  'knowledge-hub-backend/src/db/migrations/211_think_note_names.sql',
  'knowledge-hub-backend/src/db/migrations/212_chat_recovery_guidance.sql',
];
const migration = 'knowledge-hub-backend/src/db/migrations/213_chat_reading_background_guidance.sql';

test('release manifest requires explicit approval for additive numbered migrations', () => {
  assert.throws(() => approvedMigrationChanges(`A\t${migration}`, previous, [...previous, migration], false), /differ from the previous release/);
  assert.deepEqual(approvedMigrationChanges(`A\t${migration}`, previous, [...previous, migration], true), [migration]);
});

test('release manifest rejects schema edits, changed files, removals and sequence gaps', () => {
  for (const changed of [
    `M\t${schema}`,
    `M\t${previous[2]}`,
    `D\t${previous[1]}`,
    `A\tknowledge-hub-backend/src/db/migrations/214_gap.sql`,
  ]) {
    assert.throws(() => approvedMigrationChanges(changed, previous, [...previous, migration], true));
  }
});
