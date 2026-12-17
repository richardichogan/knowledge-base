import type { PromptGuidanceDefinition } from './types.js';

// Editable writing and task direction only. Output contracts, required headings, enforced limits and safety rules stay in code.
export const CONTENT_PROMPTS = [
  { id: 'think-note-names', name: 'Think: people and organisations in notes', agent: 'athena', defaultGuidance: '' },
  { id: 'blog-writing-style', name: 'Blog writing style', agent: 'calliope', defaultGuidance: '' },
  { id: 'blog-article-style-allowances', name: 'Blog article style allowances', agent: 'calliope', defaultGuidance: '' },
  { id: 'blog-argument-quality', name: 'Blog argument and voice', agent: 'calliope', defaultGuidance: '' },
  { id: 'blog-evidence-rules', name: 'Blog evidence, attribution and privacy rules', agent: 'calliope', defaultGuidance: '' },
  { id: 'blog-image-direction', name: 'Blog image direction', agent: 'calliope', defaultGuidance: '' },
  { id: 'blog-paragraph-review', name: 'Blog paragraph review', agent: 'momus', defaultGuidance: '' },
  { id: 'blog-editorial-review', name: 'Blog editorial review', agent: 'momus', defaultGuidance: '' },
  { id: 'blog-attribution-review', name: 'Blog argument and attribution review', agent: 'momus', defaultGuidance: '' },
  { id: 'blog-style-review', name: 'Blog style review', agent: 'momus', defaultGuidance: '' },
  { id: 'weekly-digest-voice', name: 'Weekly digest voice', agent: 'calliope', defaultGuidance: '' },
  { id: 'weekly-digest-blog', name: 'Weekly digest blog post', agent: 'calliope', defaultGuidance: '' },
  { id: 'weekly-digest-slack', name: 'Weekly digest Slack post', agent: 'calliope', defaultGuidance: '' },
  { id: 'morning-briefing-writer', name: 'Morning briefing writing', agent: 'argus', defaultGuidance: '' },
  { id: 'content-deep-dive', name: 'Content deep-dive strategist', agent: 'iris', defaultGuidance: '' },
  { id: 'podcast-brief-writer', name: 'Podcast preparation brief', agent: 'echo', defaultGuidance: '' },
  { id: 'chat-spec-draft', name: 'Spec draft from chat', agent: 'daedalus', defaultGuidance: '' },
] as const satisfies readonly PromptGuidanceDefinition[];
