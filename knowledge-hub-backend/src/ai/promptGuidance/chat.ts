import type { PromptGuidanceDefinition } from './types.js';

/**
 * Athena chat's editable voice, persona and task direction. Only natural-language direction lives in guidance;
 * tool use, retrieval, safety and approval rules, required note sections and output formats stay in code and are
 * appended after it, so an empty or deleted entry simply drops that direction.
 */
export const CHAT_PROMPTS = [
  { id: 'chat-athena-voice', name: 'Athena chat: conversational voice', agent: 'athena', defaultGuidance: '' },
  { id: 'chat-reading-tone', name: 'Athena chat: reading tone and intent', agent: 'athena', defaultGuidance: '' },
  { id: 'chat-structured-reading', name: 'Athena chat: summarising task and activity results', agent: 'athena', defaultGuidance: '' },
  { id: 'chat-background-tasks', name: 'Athena chat: interpreting unfinished background tasks', agent: 'athena', defaultGuidance: '' },
  { id: 'chat-colleague-register', name: 'Athena chat: sounding like a colleague', agent: 'athena', defaultGuidance: '' },
  { id: 'chat-formatting', name: 'Athena chat: reply formatting', agent: 'athena', defaultGuidance: '' },
  { id: 'chat-tool-recovery', name: 'Athena chat: recovering from tool failures', agent: 'athena', defaultGuidance: '' },
  { id: 'chat-wrap-up', name: 'Athena chat: reporting unfinished work', agent: 'athena', defaultGuidance: '' },
  { id: 'chat-public-draft', name: 'Athena chat: commissioning public copy', agent: 'athena', defaultGuidance: '' },
  { id: 'chat-draft-copy', name: 'Athena chat: returning specialist copy', agent: 'athena', defaultGuidance: '' },
  { id: 'chat-persona-brainstorming', name: 'Brainstorming partner persona', agent: 'athena', defaultGuidance: '' },
  { id: 'chat-persona-copilot-coach', name: 'Copilot Coach persona', agent: 'athena', defaultGuidance: '' },
  { id: 'chat-persona-web-designer', name: 'Web Designer persona', agent: 'athena', defaultGuidance: '' },
  { id: 'chat-mockup-design', name: 'Mock-up design direction', agent: 'athena', defaultGuidance: '' },
  { id: 'chat-persona-demo-designer', name: 'Demo Designer persona', agent: 'athena', defaultGuidance: '' },
  { id: 'chat-persona-podcast-prep', name: 'Podcast Prep persona', agent: 'athena', defaultGuidance: '' },
  { id: 'chat-evening-reflection', name: 'Evening reflection coaching', agent: 'athena', defaultGuidance: '' },
  { id: 'chat-meeting-debrief', name: 'Meeting debrief approach', agent: 'athena', defaultGuidance: '' },
  { id: 'chat-note-summary', name: 'Note summary card', agent: 'athena', defaultGuidance: '' },
  { id: 'chat-session-summary', name: 'Chat session summary', agent: 'athena', defaultGuidance: '' },
  { id: 'chat-export-general', name: 'Export to Think: general chat', agent: 'athena', defaultGuidance: '' },
  { id: 'chat-export-brainstorming', name: 'Export to Think: brainstorming chat', agent: 'athena', defaultGuidance: '' },
  { id: 'chat-export-blog-post', name: 'Export to Think: blog post chat', agent: 'athena', defaultGuidance: '' },
  { id: 'chat-export-podcast-prep', name: 'Export to Think: podcast prep chat', agent: 'athena', defaultGuidance: '' },
  { id: 'chat-export-web-designer', name: 'Export to Think: web design chat', agent: 'athena', defaultGuidance: '' },
  { id: 'chat-export-demo-designer', name: 'Export to Think: demo design chat', agent: 'athena', defaultGuidance: '' },
  // Owner-specific facts: kept only in the running instance's guidance, never in code.
  { id: 'chat-work-environment', name: 'Athena chat: owner work environment', agent: 'athena', defaultGuidance: '' },
  { id: 'offering-name-rule', name: 'Offering naming rule (chat, slides and visuals)', agent: 'athena', defaultGuidance: '' },
] as const satisfies readonly PromptGuidanceDefinition[];

export type ChatPromptId = (typeof CHAT_PROMPTS)[number]['id'];
