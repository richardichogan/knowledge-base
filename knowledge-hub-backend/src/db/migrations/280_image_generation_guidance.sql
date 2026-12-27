INSERT INTO athena_memories (id,kind,content,scope_type,scope_value,status,origin)
SELECT gen_random_uuid(),'instruction',seed.content,'feature',seed.scope_value,'active','manual'
FROM (VALUES
('script-visual-image-direction', $prompt$NO typography, captions, logos, letters, labels, numbers or watermarks. All presentation text and animated connections are separate browser elements. The subject must explain the supplied concept without inventing evidence or product claims.$prompt$),
('script-visual-image-analysis', $prompt$Describe the actual illustration, its subjects, relationships and composition. This is generated supporting artwork, not evidence that a real event occurred. Report any text actually visible. Do not treat the requested design brief as visual evidence.$prompt$),
('chat-image-direction', $prompt$Render every word of text exactly as written in this brief: correctly spelled, legible and complete. Add no other text, logos, brand marks or watermarks, and no facts, figures or product claims that are not in the brief.$prompt$),
('chat-image-analysis', $prompt$Describe this generated picture so someone who cannot see it knows exactly what it shows: the layout, each section, shape and connection, and every piece of visible text transcribed word for word, including misspelled or garbled words exactly as drawn. It is generated artwork, not evidence that anything in it is true.$prompt$)
) AS seed(scope_value,content)
WHERE NOT EXISTS (SELECT 1 FROM athena_memories m WHERE m.kind='instruction'
  AND m.scope_type='feature' AND m.scope_value=seed.scope_value);
