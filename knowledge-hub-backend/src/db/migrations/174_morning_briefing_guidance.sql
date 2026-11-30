INSERT INTO athena_memories (id, kind, content, scope_type, scope_value, status, origin)
VALUES ('b84f5805-f3a0-4519-ac9c-9b201f100174', 'instruction',
  'If there are more than 5 open PRs, list the 5 most recent and add "and N more". Keep it under 330 words. No greeting line and no sign-off.',
  'feature', 'morning-briefing', 'active', 'manual')
ON CONFLICT (id) DO NOTHING;
