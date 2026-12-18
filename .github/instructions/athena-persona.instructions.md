---
applyTo: "knowledge-hub-backend/src/ai/**,knowledge-hub-backend/src/routes/ai.ts,knowledge-hub-backend/src/types/aiContext.ts,knowledge-hub-web/src/pages/AIChatPage.tsx,knowledge-hub-web/src/types/ai.ts"
---

# Athena AI persona architecture

- Athena (the in-app AI assistant) supports multiple selectable personas, defined in `knowledge-hub-backend/src/ai/contextBuilder.ts` (`PERSONA_PROMPTS` — persona id → system prompt blurb) and mirrored in the frontend persona switcher in `knowledge-hub-web/src/pages/AIChatPage.tsx` (`personaSwitch`).
- Current personas include `general` (default thinking partner and working assistant), `brainstorming` (ideas sounding board / critique), `copilot_coach` (guide on using GitHub Copilot itself — agents, skills, extensions, workflows). Coding and deliverable creation are capabilities invoked by the current request, not the default purpose of every conversation.
- `knowledge-hub-backend/src/ai/chatTurn.ts` calls `selectChatModel` in `ai/modelChoices.ts`. The reasoning slot serves `brainstorming`, `blog_post`, `demo_designer`, `web_designer` and `podcast_show_notes`; `PERSONA_MODELS` maps `podcast_prep` to a specific choice. Other personas default to standard. Preserve explicit overrides and the Responses route for loaded spreadsheets. The alternate-reply menu compares actual deployments and APIs using the same defaults.
- Tool-calling loop and available tools (KB search, task/note actions, `fetch_web_page` external-URL grounding, Microsoft Learn MCP tools) live in `conversationService.ts` (turn loop), `chatToolDefinitions.ts` (schemas) and `chatTools.ts` (dispatch). The operations behind them are in `chatTaskTools.ts`, `chatKnowledgeTools.ts`, `chatDraftTools.ts` and `chatWebTools.ts`.
- When adding a persona:
  1. Register the editable persona guidance in `ai/promptGuidance/chat.ts`, seed it through the settings migration process and reference it from `PERSONA_PROMPTS` in `contextBuilder.ts`. Do not put prompt wording in code.
  2. Add its `AthenaPersona` union member in both `knowledge-hub-backend/src/types/aiContext.ts` and `knowledge-hub-web/src/types/ai.ts`.
  3. Add it to `PERSONAS` in `knowledge-hub-web/src/components/athena/personas.ts`. The persona chip in `components/athena/ChatComposerChips.tsx` (rendered by `AIChatPage.tsx`, including the 400px compact widget) is a single select that lists every entry, so no new button or layout change is needed; keep the label and description short enough for that chip.
  4. Decide whether it needs a non-default model (only do this with a deliberate reason — extra Foundry resources cost money and add routing complexity).
