import type { PromptGuidanceDefinition } from './types.js';

export const PUBLISHING_PROMPTS = [
  { id: 'spark-outline', name: 'Spark theme outline', agent: 'calliope', defaultGuidance: '' },
  { id: 'spark-theme-tasks', name: 'Spark theme next actions', agent: 'athena', defaultGuidance: '' },
  { id: 'podcast-script-drafting', name: 'Podcast recording script', agent: 'echo', defaultGuidance: '' },
  { id: 'podcast-synopsis-style-edit', name: 'Podcast synopsis style pass', agent: 'echo', defaultGuidance: '' },
  { id: 'podcast-daily-bluesky-posts', name: 'Podcast daily Bluesky posts', agent: 'echo', defaultGuidance: '' },
  { id: 'podcast-blog-headings', name: 'Podcast blog section headings', agent: 'calliope', defaultGuidance: '' },
  { id: 'podcast-publication-review-checks', name: 'Podcast campaign artwork and copy checks', agent: 'momus', defaultGuidance: '' },
  { id: 'publishing-editorial-voice', name: 'Editorial review and repair voice', agent: 'calliope', defaultGuidance: '' },
  { id: 'bluesky-source-comment', name: 'Bluesky source-linked comment', agent: 'calliope', defaultGuidance: '' },
  { id: 'competitor-watch-report', name: 'Competitor watch report', agent: 'argus', defaultGuidance: '' },
  { id: 'short-social-post-style', name: 'Short Bluesky/X post style', agent: 'calliope', defaultGuidance: '' },
  { id: 'linkedin-short-post-style', name: 'Short LinkedIn post style', agent: 'calliope', defaultGuidance: '' },
  { id: 'presentation-visual-playbook', name: 'Presentation visual playbook (McKinsey)', agent: 'ariadne', defaultGuidance: '' },
  { id: 'script-visual-narration-fit', name: 'Script visuals: fit the narration', agent: 'ariadne', defaultGuidance: '' },
  { id: 'imagine-html-slide-direction', name: 'Imagine slide storytelling and craft', agent: 'ariadne', defaultGuidance: '' },
] as const satisfies readonly PromptGuidanceDefinition[];
