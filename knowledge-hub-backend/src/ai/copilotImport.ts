/**
 * ai/copilotImport.ts — notes whose title starts "M365 Copilot Import:" are summaries written by M365
 * Copilot (the user cannot connect M365 to Athena, so they paste them in). They are good for recovering their
 * thinking, but they are a reconstruction, not a record of who agreed what. The caution added next to such a note
 * wherever it reaches Athena (open in Think, or found by search) is the chat-copilot-import-caution guidance entry.
 */

const TITLE_PREFIX = /^\s*M365 Copilot Import\s*:/i;

export function isCopilotImport(title: string | null | undefined): boolean {
  return title !== null && title !== undefined && TITLE_PREFIX.test(title);
}