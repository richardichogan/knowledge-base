/**
 * ai/assetTools.ts — Athena's tools for creating and changing app assets beyond notes, tasks and Sparks:
 * Discover sources and article states, Sparks, projects, Think notes by id, diagrams and mind maps.
 *
 * Each tool writes through the same services/SQL as the corresponding UI route, so Athena's changes
 * look exactly like the user's own. Nothing here deletes data: removal is limited to disabling a
 * feed, shelving/archiving an article, archiving a project, or removing shapes from a diagram
 * (which keeps its revision history).
 */
import { createHash, randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import type { LlmToolDefinition } from './foundryClient.js';
import { textToBlocks } from './markdownToNoteBlocks.js';
import {
  AI_AGENT_MODES, AI_ASSERTION_LEVELS, AI_FLOW_EDGE_TYPES, AI_FLOW_INTERACTIONS, AI_FLOW_STATES, AI_FLOW_STEP_TYPES, AI_FLOW_VOLUMES,
  AI_GATE_ACCEPTANCE_FAILURES, AI_GATE_DELEGATION_FAILURES, AI_GATE_EVALUATIONS, AI_GATE_KINDS, AI_GATE_OUTCOMES, AI_MEMORY_SCOPES, DATA_SENSITIVITIES,
  type AiFlowAgent, type AiFlowControls, type AiFlowEdge, type AiFlowGate, type AiFlowGateAcceptance, type AiFlowGateDelegation, type AiFlowGateShared,
  type AiFlowOperations, type AiFlowStep,
  type DiagramDocument, type DiagramEdge, type DiagramNode, type DiagramKind,
} from '../types/diagram.js';
import { checkAiFlow, EDGE_STYLES, layoutAiFlow, nextLaneOrder, rankFlowNodes, STEP_STYLES } from '../services/aiFlow.js';
import { layoutGeneralDiagram } from '../services/diagramLayout.js';
import { tidyDiagram } from '../services/diagramTidy.js';
import { ValidationError } from '../types/errors.js';
import { ensureLayers, ensurePages, findLayer, findPage, firstPageId, isLocked, pageDocument, pageIdOf, withPage } from '../services/diagramPages.js';
import { iconShapeSize } from '../services/diagramIconShapes.js';
import { DIAGRAM_LIMITS, currentStepType } from '../services/diagramValidation.js';
import { env } from '../config/env.js';
import { PROJECT_TYPES } from '../services/projectTypes.js';
import { resolveCompanyRefs, saveProjectRelations, reconcileOfferingLinks, type ProjectRelationsInput } from '../services/projectRelations.js';
import { syncProjectTag } from '../services/projectTag.js';
import { workflowStateSql } from '../services/discoverWorkflow.js';
import { readNoteFiling, setNoteTags } from '../services/noteTagService.js';
import { listSparks, updateSpark as saveSpark } from '../services/sparkService.js';
import { directoryReader, type DirectoryReader } from '../services/directory.js';
import { attachNoteDocument, detachNoteDocument } from '../services/noteDocuments.js';
import { toolException } from './chatFailures.js';

export const ASSET_WRITE_TOOLS = [
  'add_discover_source', 'update_discover_source', 'set_discover_item_state', 'update_spark',
  'create_project', 'update_project', 'update_note', 'set_note_tags', 'attach_document_to_note', 'detach_document_from_note',
  'create_diagram', 'update_diagram', 'set_diagram_projects', 'create_mind_map', 'import_diagram_file',
  'create_weekly_microsoft_digest',
] as const;
type AssetToolName = typeof ASSET_WRITE_TOOLS[number] | 'read_note_tags' | 'read_sparks' | 'read_people' | 'search_diagram_library';

export function isAssetTool(name: string): name is AssetToolName {
  return name === 'read_note_tags' || name === 'read_sparks' || name === 'read_people' || name === 'search_diagram_library'
    || (ASSET_WRITE_TOOLS as readonly string[]).includes(name);
}

const PEOPLE_PAGE = 10;

async function readPeople(db: Pool, args: Record<string, unknown>, reader: DirectoryReader): Promise<unknown> {
  const id = str(args['personId']);
  const search = str(args['search']);
  if (!id && !search) return { error: 'Provide a personId or a search term (name, organisation, role or email).' };
  const url = (personId: string): string => `${env.FRONTEND_BASE_URL}/people?personId=${personId}`;
  if (!id) {
    const { people, totalMatches } = await reader.search(db, search ?? '');
    return {
      people: people.map(person => ({ ...person, url: url(person.id) })),
      totalMatches,
      ...(totalMatches > PEOPLE_PAGE ? { note: `Showing the first ${PEOPLE_PAGE} of ${totalMatches} matches; narrow the search.` } : {}),
      guidance: 'Read one contact with personId for notes, email topics and workstream roles; manage_person_agenda reads and changes their "To raise" list and keep-in-touch cadence. These are saved contact records, not evidence of current activity.',
    };
  }
  const { person, relationships } = await reader.detail(db, id);
  return {
    person: { ...person, url: url(person.id) },
    relationships,
    guidance: 'Email counts and topics describe the source period only. Do not invent job titles or relationships that are not recorded here.',
  };
}

const DISCOVER_STATES = ['to-review', 'saved', 'blog', 'archived', 'published', 'shelved'] as const;
const PROJECT_CATEGORIES = ['work', 'personal', 'side-hustle'] as const;
const PROJECT_PRIORITIES = ['low', 'medium', 'high'] as const;
const PROJECT_IMPORTANCE = ['critical', 'high', 'normal', 'low'] as const;
const PROJECT_LIFECYCLE = ['active', 'paused', 'completed', 'archived'] as const;
const NODE_KINDS = ['process', 'decision', 'hexagon', 'terminator', 'document'] as const;
const MAX_DIAGRAM_NODES = 80;
const MAX_MAP_IDEAS = 60;
const MAX_PROJECT_ID_CHARS = 60;
const PERCENTAGE_MAX = 100;
const MAX_LANE_DESCRIPTION_CHARS = 2_000;
const MAX_GOVERNANCE_FINDINGS = 10;

/** Diagram colour names → saved (light-theme) fill and border, as the editor's swatches use. */
export const DIAGRAM_COLOURS: Record<string, { fill: string; stroke: string }> = {
  grey: { fill: '#ffffff', stroke: '#161616' },
  blue: { fill: '#edf5ff', stroke: '#0f62fe' },
  green: { fill: '#defbe6', stroke: '#198038' },
  yellow: { fill: '#fcf4d6', stroke: '#b28600' },
  red: { fill: '#fff1f1', stroke: '#da1e28' },
  purple: { fill: '#f6f2ff', stroke: '#8a3ffc' },
};
const COLOUR_NAMES = Object.keys(DIAGRAM_COLOURS);
const NODE_SIZE: Record<typeof NODE_KINDS[number], { width: number; height: number }> = {
  process: { width: 160, height: 64 },
  decision: { width: 140, height: 90 },
  hexagon: { width: 160, height: 80 },
  terminator: { width: 160, height: 52 },
  document: { width: 160, height: 80 },
};
const LAYOUT = { left: 80, top: 80, gap: 80 };
const STROKE_STYLES = ['solid', 'dashed', 'dotted'] as const;
const EDGE_ARROWS = ['none', 'start', 'end', 'both'] as const;
const EDGE_ROUTES = ['straight', 'orthogonal'] as const;
const ALIGN_MODES = ['left', 'center', 'right', 'top', 'middle', 'bottom'] as const;
const MIN_EDITED_SIZE = 20;
const MAX_PAGE_NAME_CHARS = 80;
/** Keys resolveLibraryRefs adds to a copy of the arguments; any the model sends are dropped first. */
const RESOLVED_ASSET = '_assetId';
const RESOLVED_DOCUMENT = '_document';
const MAX_INSERT_ITEMS = 10;
const LIBRARY_SEARCH_LIMIT = 40;
const LIBRARY_SEARCH_LIMIT_MIXED = 20;
const CONTAINER_KINDS: readonly DiagramKind[] = ['container', 'swimlane'];

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);
const oneOf = <T extends string>(v: unknown, allowed: readonly T[]): T | undefined =>
  typeof v === 'string' && (allowed as readonly string[]).includes(v) ? v as T : undefined;

const textList = (description: string): { type: string; items: { type: string }; description: string } =>
  ({ type: 'array', items: { type: 'string' }, description });
/** AI flow step metadata accepted on shapes; only record what the user stated or the sources show. */
const aiFlowStepProperties = {
  lane: { type: 'string', description: 'AI flow: key, label or id of the lane this step sits in.' },
  stepType: {
    type: 'string', enum: [...AI_FLOW_STEP_TYPES],
    description: 'AI flow: channel_interaction (customer touchpoint), human_task, digital_steward (orchestrates and oversees digital workers and specialist agents), digital_worker (AI agent that carries out process tasks), specialist_agent (AI agent with deep domain expertise called on for specific tasks), decision_gate (governance control point between agents, e.g. Digital Steward and Digital Worker: may work begin, may returned work be used, or escalate to a human), decision_rules (deterministic rules), integration (system/API call), data_operation (read/write a store), external_party. Sets the default shape and colour.',
  },
  state: { type: 'string', enum: [...AI_FLOW_STATES], description: 'AI flow: part of the existing process, the future (target) process, or both.' },
  actor: { type: 'string', description: 'AI flow: who or what performs the step.' },
  systems: textList('AI flow: systems involved.'),
  dataIn: textList('AI flow: data the step consumes.'),
  dataOut: textList('AI flow: data the step produces.'),
  agent: {
    type: 'object',
    description: 'AI flow: for digital_steward, digital_worker and specialist_agent steps.',
    properties: {
      role: { type: 'string' },
      mode: { type: 'string', enum: [...AI_AGENT_MODES], description: 'Autonomy: assistive (A1, human decides) to autonomous (A4, acts alone).' },
      assertion: { type: 'string', enum: [...AI_ASSERTION_LEVELS], description: 'How binding its output is: signal, advisory or authoritative.' },
      orchestrator: { type: 'string', description: 'The orchestrating agent, if any.' },
      tools: textList('Tools/APIs the agent can call.'),
      knowledge: textList('Knowledge sources it is grounded on.'),
      guardrails: textList('Guardrails constraining it.'),
      escalationPath: { type: 'string', description: 'Where it escalates when unsure or out of bounds.' },
      decisionBoundary: { type: 'string', description: 'What it may and may not decide.' },
      confidenceThreshold: { type: 'number', description: '0–1 confidence below which it escalates.' },
      memory: { type: 'string', enum: [...AI_MEMORY_SCOPES] },
      model: { type: 'string' },
      promptVersion: { type: 'string' },
    },
  },
  controls: {
    type: 'object',
    description: 'AI flow: governance controls on the step.',
    properties: {
      sensitivity: { type: 'string', enum: [...DATA_SENSITIVITIES], description: 'Most sensitive data the step handles.' },
      authRequired: { type: 'boolean' }, authModel: { type: 'string' },
      auditLogging: { type: 'boolean' }, humanApproval: { type: 'boolean' },
      regulatoryTags: textList('e.g. GDPR, FCA Consumer Duty, EU AI Act.'),
    },
  },
  operations: {
    type: 'object',
    description: 'AI flow: operational characteristics.',
    properties: {
      volume: { type: 'string', enum: [...AI_FLOW_VOLUMES] }, sla: { type: 'string' },
      failureHandling: { type: 'string' }, monitoring: { type: 'string' },
    },
  },
  gate: {
    type: 'object',
    description: 'AI flow: decision_gate steps only. The control rules the gate applies; record only what the user stated or the sources show. Route escalation through a connector with gateOutcome "escalate" to a human_task.',
    properties: {
      gateKind: { type: 'string', enum: [...AI_GATE_KINDS], description: 'delegation_acceptance (Steward ? Worker: may work begin, may returned work be used), acceptance (consolidation check on returned work), action_authorisation (before settlement, adverse decisions or customer communication). Defaults to delegation_acceptance.' },
      delegation: {
        type: 'object', description: 'Delegation (Steward ? Worker): may work begin?',
        properties: {
          permittedWork: { type: 'string' }, authorityLimits: { type: 'string' },
          requiredInputs: textList('Inputs that must be present before work begins.'), obligations: textList('Obligations the worker must meet.'),
          approvalConditions: { type: 'string' }, evidence: textList('Evidence recorded for the delegation decision.'),
          onFail: { type: 'string', enum: [...AI_GATE_DELEGATION_FAILURES] },
        },
      },
      acceptance: {
        type: 'object', description: 'Acceptance (Worker ? Steward): may the returned work be used? Returned work is not approved work.',
        properties: {
          requiredOutputs: textList('Outputs the worker must return.'), validationCriteria: { type: 'string' },
          uncertaintyHandling: { type: 'string', description: 'Low confidence, conflicting evidence and exceptions.' },
          humanReviewConditions: { type: 'string' }, evidence: textList('Evidence recorded for the acceptance decision.'),
          onFail: { type: 'string', enum: [...AI_GATE_ACCEPTANCE_FAILURES] },
        },
      },
      shared: {
        type: 'object', description: 'Governance shared by both directions.',
        properties: {
          accountableOwner: { type: 'string' }, controlRefs: textList('Policy or control ids with versions.'),
          enforcedBy: { type: 'string', description: 'Component that enforces the gate.' }, overrideAuthority: { type: 'string' },
          pendingBehaviour: { type: 'string', description: 'What happens while a decision is pending.' },
          recordRequirements: textList('What the decision record must retain.'),
        },
      },
    },
  },
};
const aiFlowEdgeProperties = {
  edgeType: {
    type: 'string', enum: [...AI_FLOW_EDGE_TYPES],
    description: 'AI flow: primary_flow (main path), supporting_flow, conditional_flow (only when a condition holds), dependency, control (a governance check acting on a step). Defaults to primary_flow.',
  },
  interaction: { type: 'string', enum: [...AI_FLOW_INTERACTIONS], description: 'AI flow: sync, async, agent_handoff or human_handoff.' },
  payload: { type: 'string', description: 'AI flow: what is passed along.' },
  sensitivity: { type: 'string', enum: [...DATA_SENSITIVITIES] },
  auth: { type: 'string', description: 'AI flow: how the hop is authenticated.' },
  condition: { type: 'string', description: 'AI flow: when a conditional flow is taken.' },
  gateEvaluation: { type: 'string', enum: [...AI_GATE_EVALUATIONS], description: 'AI flow: on a connector to or from a decision_gate, which evaluation it carries.' },
  gateOutcome: { type: 'string', enum: [...AI_GATE_OUTCOMES], description: 'AI flow: on a connector from a decision_gate, the outcome it represents. Escalate goes to a named human_task.' },
};
const diagramNodeSchema = {
  type: 'object',
  properties: {
    key: { type: 'string', description: 'Short handle used by connectors in this call (defaults to the label).' },
    label: { type: 'string' },
    description: { type: 'string', description: 'Explanation shown inside the shape below its bold-default title, separated by one blank line. When footnote is true, the description goes to the Notes panel instead. Existing shape sizes stay unchanged; text wraps and clips.' },
    kind: { type: 'string', enum: [...NODE_KINDS] },
    icon: { type: 'string', description: 'Microsoft icon id or exact name from search_diagram_library. The shape becomes that icon with the label as its caption; kind and colour are ignored.' },
    colour: { type: 'string', enum: COLOUR_NAMES, description: 'Border/fill colour. Use colours consistently by meaning and name them in the legend. In an AI flow, leave it out so the step type sets the colour.' },
    footnote: { type: 'boolean', description: 'Add a numbered footnote marker showing the description.' },
    ...aiFlowStepProperties,
  },
  required: ['label'],
};
const diagramEdgeSchema = {
  type: 'object',
  properties: {
    from: { type: 'string', description: 'Key, label or id of the source shape.' },
    to: { type: 'string', description: 'Key, label or id of the target shape.' },
    label: { type: 'string' },
    dashed: { type: 'boolean' },
    ...aiFlowEdgeProperties,
  },
  required: ['from', 'to'],
};
const laneSchema = {
  type: 'array',
  description: 'AI flow lanes, top to bottom: one per team, persona, channel, agent group or system that performs steps.',
  items: {
    type: 'object',
    properties: {
      key: { type: 'string', description: 'Short handle steps use in "lane" (defaults to the label).' },
      label: { type: 'string' },
      owner: { type: 'string', description: 'Owning team or persona, shown in the lane header.' },
      description: { type: 'string' },
    },
    required: ['label'],
  },
};
const legendSchema = {
  type: 'array',
  description: 'Key explaining what each colour means.',
  items: { type: 'object', properties: { colour: { type: 'string', enum: COLOUR_NAMES }, label: { type: 'string' } }, required: ['colour', 'label'] },
};

export function getAssetToolDefinitions(): LlmToolDefinition[] {
  const fn = (name: string, description: string, properties: Record<string, unknown>, required: string[] = []): LlmToolDefinition => ({
    type: 'function', function: { name, description, parameters: { type: 'object', properties, required } },
  });
  return [
    fn('add_discover_source',
      'Subscribes Discover to an RSS/Atom feed, public blog listing or YouTube channel. The source is checked first; only report it as added when this returns success. Check get_discover_sources first to avoid duplicates. Website posts require verified publication dates and use the existing 14-day import window. Report returned warnings accurately.',
      {
        title: { type: 'string', description: 'Display name, e.g. "Azure Updates".' },
        feedUrl: { type: 'string', description: 'RSS/Atom feed, public blog listing or YouTube channel URL, not an individual article URL.' },
        groupName: { type: 'string', description: 'Vendor group, e.g. Microsoft, GitHub, Google, AWS, OpenAI, IBM, Other.' },
      }, ['title', 'feedUrl']),
    fn('update_discover_source',
      'Renames, regroups, disables or re-enables an existing Discover feed (from get_discover_sources). Disabling keeps its articles.',
      {
        sourceId: { type: 'string', description: 'Source id, or its exact title.' },
        title: { type: 'string' }, groupName: { type: 'string' },
        active: { type: 'boolean', description: 'false disables the feed, true re-enables it.' },
      }, ['sourceId']),
    fn('set_discover_item_state',
      'Moves a Discover article between To Review, Saved, Blog, Shelved, Archived and Published (e.g. restore a shelved article).',
      {
        itemId: { type: 'string', description: 'Discover item id, or the article URL.' },
        state: { type: 'string', enum: [...DISCOVER_STATES] },
      }, ['itemId', 'state']),
    fn('read_sparks', 'Read a saved Spark by id, or search for up to six Sparks. Returns text, source and theme. For a long Spark, read the same id at nextOffset. Questions are not evidence or settled beliefs.',
      { sparkId: { type: 'string' }, search: { type: 'string' }, offset: { type: 'integer', minimum: 0 } }),
    fn('read_people', 'Read-only lookup of saved People contacts. With search: up to ten contacts matching a name, organisation, role or email. With personId: one contact with notes, email topics, company and workstream roles. Use this when a person is named without an @mention. Never guess which contact is meant when several match: ask.',
      { personId: { type: 'string', description: 'Contact id from a previous search or an @mention link.' }, search: { type: 'string' } }),
    fn('update_spark', 'Edits an existing Spark when requested. For a text edit, read_sparks first and pass its unchanged body as expectedBody.',
      { sparkId: { type: 'string' }, expectedBody: { type: 'string' }, body: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } } }, ['sparkId']),
    fn('create_project', 'Creates a new workstream (stored as a project). Only when the user asks for a workstream; check the workstream catalogue first so you don\'t duplicate one.',
      {
        name: { type: 'string' }, id: { type: 'string', description: 'Optional short kebab-case id.' },
        description: { type: 'string' }, goal: { type: 'string' },
        projectType: { type: 'string', enum: [...PROJECT_TYPES], description: 'Nature of the work: project (delivery for a client or internal), opportunity (a sales pursuit), offering (something sold, e.g. Imagine), ongoing responsibility (bau), aspiration, exploration or side-project. Select only as requested; do not invent completion dates for ongoing work.' },
        category: { type: 'string', enum: [...PROJECT_CATEGORIES] }, priority: { type: 'string', enum: [...PROJECT_PRIORITIES] },
        importance: { type: 'string', enum: [...PROJECT_IMPORTANCE] }, tags: { type: 'array', items: { type: 'string' } },
        clientCompany: { type: 'string', description: 'Client company name or id (projects and opportunities). Use an empty string to clear it.' },
        partnerCompanies: { type: 'array', items: { type: 'string' }, description: 'Partner company names or ids; replaces the existing partners.' },
        offering: { type: 'string', description: 'Offering this sells or is related to (an offering-type workstream id or name). Empty string clears it.' },
        offeringRelation: { type: 'string', enum: ['sells', 'related'], description: 'sells for an opportunity selling the offering; related otherwise. Defaults to sells for opportunities, related for other work.' },
      }, ['name']),
    fn('update_project', 'Updates a workstream: name, description, goal, work type, category, priority, importance, state (active/paused/completed/archived), tags, client company, partner companies or linked offering. Tags and partners given replace the existing ones.',
      {
        projectId: { type: 'string', description: 'Workstream id or exact name.' },
        name: { type: 'string' }, description: { type: 'string' }, goal: { type: 'string' },
        projectType: { type: 'string', enum: [...PROJECT_TYPES] },
        category: { type: 'string', enum: [...PROJECT_CATEGORIES] }, priority: { type: 'string', enum: [...PROJECT_PRIORITIES] },
        importance: { type: 'string', enum: [...PROJECT_IMPORTANCE] }, lifecycleState: { type: 'string', enum: [...PROJECT_LIFECYCLE] },
        tags: { type: 'array', items: { type: 'string' } },
        clientCompany: { type: 'string', description: 'Client company name or id (projects and opportunities). Use an empty string to clear it.' },
        partnerCompanies: { type: 'array', items: { type: 'string' }, description: 'Partner company names or ids; replaces the existing partners.' },
        offering: { type: 'string', description: 'Offering this sells or is related to (an offering-type workstream id or name). Empty string clears it.' },
        offeringRelation: { type: 'string', enum: ['sells', 'related'], description: 'sells for an opportunity selling the offering; related otherwise. Defaults to sells for opportunities, related for other work.' },
      }, ['projectId']),
    fn('set_diagram_projects',
      'Files a saved diagram under its owning workstream, records the other workstreams it is also used in, and/or sets its taxonomy tags. usedInProjectIds and tags each replace the existing list; the owning workstream is never listed in usedInProjectIds.',
      {
        diagramId: { type: 'string' },
        projectId: { type: 'string', description: 'Owning workstream id or exact name. Empty string removes the owner.' },
        usedInProjectIds: { type: 'array', items: { type: 'string' }, description: 'Workstream ids or exact names the diagram is also used in.' },
        tags: { type: 'array', items: { type: 'string' }, description: 'Existing taxonomy tag names or ids; replaces the diagram\'s tags. Unknown names are rejected, not created. Empty array clears them.' },
      }, ['diagramId']),
    fn('read_note_tags',
      'Reads a Think note\'s saved taxonomy tags, full parent/child folder paths and expectedTagIds for conflict-safe editing. Also lists available existing folders in pages of 100; follow nextOffset when hasMore is true. This reads filing metadata, not the note body.',
      { noteId: { type: 'string' }, offset: { type: 'integer', minimum: 0 } }, ['noteId']),
    fn('set_note_tags',
      'Files a Think note under existing tag folders, replacing only its tags using the same protected service as Properties. First read_note_tags; preserve unrelated tags unless the user asks to remove them. Requires the complete expectedTagIds from that read, rejects stale edits, and never changes the body, editor draft or workstream. Tag folders are not physical folders.',
      { noteId: { type: 'string' }, tagIds: textList('Complete desired tag UUID set; [] clears all tags.'),
        expectedTagIds: textList('Complete saved tag UUID set from the latest read_note_tags result.') },
      ['noteId', 'tagIds', 'expectedTagIds']),
    fn('attach_document_to_note',
      'Attaches an existing Library document (a content-item id from search_library, search_knowledge_base or the attached-documents list) to a Think note, using the same service as the note\'s Documents panel. Links only: the document stays one Library record and can sit on several notes. Never changes the note body. Returns the note\'s full attachment list.',
      { noteId: { type: 'string', description: 'Think note UUID.' }, contentItemId: { type: 'string', description: 'Library document content-item UUID.' } },
      ['noteId', 'contentItemId']),
    fn('detach_document_from_note',
      'Removes a document from a Think note\'s attachments. Only the link is removed; the document is never deleted from the Library or from other notes. Returns the remaining attachment list.',
      { noteId: { type: 'string', description: 'Think note UUID.' }, contentItemId: { type: 'string', description: 'Attached document content-item UUID.' } },
      ['noteId', 'contentItemId']),
    fn('update_note',
      'Changes a saved Think note by id, even when it is not open: append content, replace the whole body (a checkpoint of the previous version is kept in its history), rename it, or move it to another workstream. For the note open beside the chat use propose_note_edit instead.',
      {
        noteId: { type: 'string' },
        mode: { type: 'string', enum: ['append', 'replace'], description: 'How to apply content. Defaults to append.' },
        content: { type: 'string', description: 'Markdown: blank lines separate paragraphs; #, ##, ### make headings; - bullets. Script notes also support [colour=teal|yellow|pink|plain]...[/colour] emphasis and [pause]/[beat] visual cues, saved as native rich content.' },
        title: { type: 'string' },
        projectId: { type: 'string' },
      }, ['noteId']),
    fn('create_diagram',
      'Low-level diagram creation. Prefer hand_off_to_specialist with specialist daedalus for user-requested drawings, image reconstruction and composed layouts; it produces a separate editable candidate with proper grouping. ' +
      'Creates a new diagram (Think → Diagrams) from shapes and connectors, laid out automatically in aligned, evenly spaced columns with centred branches and separate feedback routes. Use for architectures, flows and processes. ' +
      'Plan the main reading path first, give shapes in logical reading order, keep labels concise, put explanations in descriptions/footnotes, and distinguish primary flow from supporting or return paths. Keep related branches together rather than producing a sprawling list of boxes. ' +
      'When asked to match a saved diagram, read it first and preserve its grouping, hierarchy and visual rhythm. Colour shapes by meaning and add a legend for the colours. ' +
      'For an AI flow / governance diagram (an agentic or AI-assisted process mapped to agents, tools and controls) set diagramType "ai-flow", give lanes (one per team, persona, channel, agent group or system, with its owner) and give every step a lane and a stepType; ' +
      'fill agent details on AI steps and controls where data is sensitive. Only record agents, tools and controls the user stated or the sources show — leave unknowns out so the governance findings in the result show the gaps. Lanes and steps are laid out as swimlanes.',
      {
        title: { type: 'string' }, description: { type: 'string' },
        projectId: { type: 'string', description: 'Workstream to file it under.' },
        diagramType: { type: 'string', enum: ['general', 'ai-flow', 'whiteboard'], description: 'ai-flow for an AI flow / governance swimlane diagram; whiteboard for a meeting whiteboard (pen ink, sticky notes, shapes). Defaults to general, or ai-flow when lanes are given.' },
        lanes: laneSchema,
        nodes: { type: 'array', items: diagramNodeSchema },
        edges: { type: 'array', items: diagramEdgeSchema },
        legend: legendSchema,
        template: { type: 'string', description: 'Saved template or exemplar id (or exact name) from search_diagram_library to start from; nodes are then optional and are added beside it.' },
      }, ['title']),
    fn('update_diagram',
      'For small explicit edits only. Redraws, matching an image and substantial layout changes belong to Ariadne (hand_off_to_specialist); never approximate its groups with a flat list of boxes. ' +
      'Changes a saved diagram (find it with search_diagrams/read_diagram): add shapes (including Microsoft icons) and connectors, add copies of saved shapes or templates, relabel/recolour/describe shapes, move, resize, restyle or regroup shapes, align or evenly space them, remove shapes or connectors, add, rename or remove pages, move shapes between pages, manage layers, lock or unlock shapes, set the legend or rename it. Earlier versions stay in its history. ' +
      'For the diagram open beside the chat this returns a proposal the owner applies or discards; it is not saved until applied. ' +
      'For AI flow diagrams it can also add lanes, move steps between lanes, set step, agent, control and connector metadata, and re-run the swimlane layout (it re-runs automatically when lanes or steps are added or moved).',
      {
        diagramId: { type: 'string' }, title: { type: 'string' },
        diagramType: { type: 'string', enum: ['general', 'ai-flow', 'whiteboard'], description: 'Switch the diagram type.' },
        addLanes: laneSchema,
        addNodes: { type: 'array', items: diagramNodeSchema },
        addEdges: { type: 'array', items: diagramEdgeSchema },
        updateNodes: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              node: { type: 'string', description: 'Id or current label.' }, label: { type: 'string' }, description: { type: 'string' },
              colour: { type: 'string', enum: COLOUR_NAMES }, footnote: { type: 'boolean' },
              x: { type: 'number', description: 'New left edge. Contained shapes move with it.' },
              y: { type: 'number', description: 'New top edge. Contained shapes move with it.' },
              width: { type: 'number', minimum: 20 }, height: { type: 'number', minimum: 20 },
              parent: { type: 'string', description: 'Id or label of the group or swimlane to put the shape in, or "none" to take it out.' },
              borderStyle: { type: 'string', enum: [...STROKE_STYLES] },
              textSize: { type: 'integer', minimum: DIAGRAM_LIMITS.minFontSize, maximum: DIAGRAM_LIMITS.maxFontSize },
              page: { type: 'string', description: 'Page id or name to move the shape (and its contents) to. Connectors to shapes left behind are removed.' },
              layer: { type: 'string', description: 'Layer id or name to put the shape on.' },
              locked: { type: 'boolean', description: 'Lock or unlock the shape. Locked shapes (or shapes on a locked layer) cannot otherwise be changed.' },
              linkPage: { type: 'string', description: 'Page id or name the shape opens when its link badge is clicked, or "none" to remove the link.' },
              ...aiFlowStepProperties,
              owner: { type: 'string', description: 'AI flow lanes only: owning team or persona.' },
              order: { type: 'number', description: 'AI flow lanes only: position, lower is higher up.' },
            },
            required: ['node'],
          },
          description: 'AI flow metadata given here is merged into what the shape already has.',
        },
        updateEdges: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              edge: { type: 'string', description: 'Connector id. Or give from and to instead.' },
              from: { type: 'string' }, to: { type: 'string' },
              label: { type: 'string' }, dashed: { type: 'boolean' },
              arrows: { type: 'string', enum: [...EDGE_ARROWS] }, route: { type: 'string', enum: [...EDGE_ROUTES] },
              ...aiFlowEdgeProperties,
            },
          },
        },
        removeNodes: { type: 'array', items: { type: 'string' }, description: 'Ids or labels; their connectors go too.' },
        removeEdges: {
          type: 'array',
          items: { type: 'object', properties: { edge: { type: 'string', description: 'Connector id. Or give from and to instead.' }, from: { type: 'string' }, to: { type: 'string' } } },
        },
        align: {
          type: 'array',
          items: { type: 'object', properties: { nodes: { type: 'array', items: { type: 'string' }, minItems: 2 }, mode: { type: 'string', enum: [...ALIGN_MODES] } }, required: ['nodes', 'mode'] },
          description: 'Line shapes up along an edge or centre line of the selection.',
        },
        distribute: {
          type: 'array',
          items: { type: 'object', properties: { nodes: { type: 'array', items: { type: 'string' }, minItems: 3 }, axis: { type: 'string', enum: ['horizontal', 'vertical'] } }, required: ['nodes', 'axis'] },
          description: 'Space shapes with equal gaps between the outermost two.',
        },
        relayout: { type: 'boolean', description: 'Explicitly tidy the page as the editor\'s Tidy does: aligned rows and columns, equal gaps, consistent sizes, panels fitted to their cards (swimlanes for an AI flow). Preserves containers and their children. Leave false for content/style edits to keep the user\'s layout.' },
        legend: legendSchema,
        page: { type: 'string', description: 'Page id or name that added shapes, lanes and relayout apply to. Defaults to the first page.' },
        addPages: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] }, description: 'New pages, added after the existing ones.' },
        renamePages: { type: 'array', items: { type: 'object', properties: { page: { type: 'string' }, name: { type: 'string' } }, required: ['page', 'name'] } },
        removePages: { type: 'array', items: { type: 'string' }, description: 'Page ids or names; everything on them is removed.' },
        addLayers: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] }, description: 'New layers, shared by every page.' },
        updateLayers: {
          type: 'array',
          items: { type: 'object', properties: { layer: { type: 'string' }, name: { type: 'string' }, visible: { type: 'boolean' }, locked: { type: 'boolean' } }, required: ['layer'] },
        },
        insertItems: {
          type: 'array', maxItems: MAX_INSERT_ITEMS,
          items: {
            type: 'object',
            properties: {
              item: { type: 'string', description: 'Saved shape or template id (or exact name) from search_diagram_library.' },
              x: { type: 'number', description: 'Left edge to place it at. Defaults to the right of the page\'s existing shapes.' },
              y: { type: 'number', description: 'Top edge to place it at.' },
            },
            required: ['item'],
          },
          description: 'Adds copies of saved shapes or templates (their shapes, connectors and images) to the page.',
        },
      }, ['diagramId']),
    fn('search_diagram_library',
      'Finds reusable diagram content: Microsoft architecture icons (Azure, Power Platform, Fabric, Microsoft 365 symbols), the owner\'s saved shapes and templates, and their exemplar diagrams as templates. ' +
        'Use an icon id in a shape\'s icon (create_diagram nodes, update_diagram addNodes); use a shape or template id in update_diagram insertItems or create_diagram template.',
      {
        query: { type: 'string', description: 'Words to match, e.g. "key vault" or "process".' },
        kind: { type: 'string', enum: ['icon', 'shape', 'template', 'all'], description: 'Defaults to all.' },
      }),
    fn('create_mind_map',
      'Creates a new mind map (Think → Canvases) with a central idea and branches. Each idea can hang off the centre or off an earlier idea.',
      {
        title: { type: 'string' }, projectId: { type: 'string' },
        centre: { type: 'string', description: 'Central idea; defaults to the title.' },
        ideas: {
          type: 'array',
          items: {
            type: 'object',
            properties: { label: { type: 'string' }, body: { type: 'string' }, parent: { type: 'string', description: 'Label of an earlier idea; omit for the centre.' } },
            required: ['label'],
          },
        },
      }, ['title', 'ideas']),
    fn('import_diagram_file',
      'Imports a draw.io (.drawio) or Visio (.vsdx) file from the Library (for example one attached in this chat) as new editable diagrams, one per page. Never overwrites an existing diagram. ' +
        'The result lists each new diagram and anything that could not be matched exactly.',
      {
        documentId: { type: 'string', description: 'Library content-item id of the .drawio or .vsdx file.' },
        projectId: { type: 'string', description: 'Workstream to file the new diagrams under.' },
      }, ['documentId']),
    fn('create_weekly_microsoft_digest',
      'Queues the saved Weekly Microsoft updates job using its configured prompt, output destinations and approval policy. ' +
        'Covers the previous full Monday–Sunday. For changing schedules, prompts or approvals use manage_scheduled_jobs. Returns a run link; do not claim publishing completed.',
      {}, []),
  ];
}

export async function executeAssetTool(db: Pool, name: AssetToolName, args: Record<string, unknown>, openNoteId?: string, sessionId?: string, directory: DirectoryReader = directoryReader): Promise<unknown> {
  try {
    switch (name) {
      case 'add_discover_source': return await addDiscoverSource(db, args);
      case 'update_discover_source': return await updateDiscoverSource(db, args);
      case 'set_discover_item_state': return await setDiscoverItemState(db, args);
      case 'read_sparks': {
        if (!sessionId) return { error: 'A chat session is required to check Spark visibility.' };
        const id = str(args['sparkId']);
        const search = str(args['search']);
        const offset = args['offset'] ?? 0;
        if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0 || offset && !id) return { error: 'Provide a nonnegative text offset for one Spark ID.' };
        const pageChars = 3200;
        return { sparks: (await listSparks(db, { limit: 6, ...(id && { id }), ...(search && { search }) }, { sessionId }))
          .map(s => ({ ...s, body: s.body.slice(offset, offset + pageChars), totalChars: s.body.length,
            version: createHash('sha256').update(s.body).digest('hex'),
            nextOffset: s.body.length > offset + pageChars ? offset + pageChars : null })) };
      }
      case 'read_people': return await readPeople(db, args, directory);
      case 'search_diagram_library': return await searchDiagramLibrary(args);
      case 'update_spark': return await updateSpark(db, args, sessionId);
      case 'create_project': return await createProject(db, args);
      case 'update_project': return await updateProject(db, args);
      case 'update_note': return await updateNote(db, args, openNoteId);
      case 'read_note_tags': {
        const noteId = str(args['noteId']);
        if (!noteId) return { error: 'noteId is required.' };
        return await readNoteFiling(db, noteId, args['offset'] ?? 0);
      }
      case 'set_note_tags': {
        const noteId = str(args['noteId']);
        if (!noteId) return { error: 'noteId is required.' };
        const saved = await setNoteTags(db, noteId, args['tagIds'], args['expectedTagIds']);
        return { success: true, ...saved };
      }
      case 'attach_document_to_note': {
        const documents = await attachNoteDocument(db, args['noteId'], args['contentItemId']);
        return { success: true, attached: str(args['contentItemId']), documents };
      }
      case 'detach_document_from_note': {
        const { removed, documents } = await detachNoteDocument(db, args['noteId'], args['contentItemId']);
        return removed
          ? { success: true, detached: str(args['contentItemId']), documents, note: 'The document remains in the Library.' }
          : { success: false, error: 'That document was not attached to this note; nothing changed.', documents };
      }
      case 'create_diagram': return await createDiagram(db, args);
      case 'update_diagram': return await updateDiagram(args);
      case 'set_diagram_projects': return await setDiagramProjects(db, args);
      case 'create_mind_map': return await createMindMap(db, args);
      case 'import_diagram_file': return await importDiagramFromLibrary(db, args);
      case 'create_weekly_microsoft_digest': {
        if (env.NODE_ENV !== 'production') return { error: 'Scheduled job execution is disabled on development servers.' };
        const { enqueue, getJob } = await import('../jobs/store.js');
        const job = await getJob(db, 'a7000000-0000-4000-8000-000000000002');
        const run = await enqueue(db, job, new Date(), `manual:${randomUUID()}`, false, 'chat:weekly-digest');
        return { queued: true, runId: run.id, url: `${env.FRONTEND_BASE_URL}/jobs?jobId=${job.id}`, approval: job.definition.approval };
      }
    }
  } catch (err) {
    return toolException(err, 'The operation could not be confirmed.');
  }
}

// ── Discover ─────────────────────────────────────────────────────────────────

async function addDiscoverSource(db: Pool, args: Record<string, unknown>): Promise<unknown> {
  const title = str(args['title']);
  const feedUrl = str(args['feedUrl']);
  if (title === undefined || feedUrl === undefined) return { error: 'A title and a public source URL are needed.' };
  const { addDiscoverySource } = await import('../integrations/discovery/feedSync.js');
  const source = await addDiscoverySource(db, title, feedUrl, str(args['groupName']) ?? 'Other');
  return {
    success: true, sourceId: source.id, ...source,
    note: 'Source saved and enabled. Articles from the last 14 days appear after the next check (about every 30 minutes). Website posts without verified publication dates are skipped; see lastWarning.',
  };
}

async function updateDiscoverSource(db: Pool, args: Record<string, unknown>): Promise<unknown> {
  const ref = str(args['sourceId']);
  if (ref === undefined) return { error: 'sourceId is required.' };
  const active = typeof args['active'] === 'boolean' ? args['active'] : null;
  const { rows } = await db.query<{ id: string; title: string; group_name: string; is_active: boolean }>(
    `UPDATE discovery_sources
        SET is_active = COALESCE($2, is_active), title = COALESCE($3, title), group_name = COALESCE($4, group_name),
            last_error = CASE WHEN $2 = true THEN NULL ELSE last_error END
      WHERE id::text = $1 OR (lower(title) = lower($1) AND NOT EXISTS (SELECT 1 FROM discovery_sources WHERE id::text = $1))
      RETURNING id::text, title, group_name, is_active`,
    [ref, active, str(args['title']) ?? null, str(args['groupName']) ?? null],
  );
  if (rows.length === 0) return { error: 'No Discover source with that id or title. Use get_discover_sources.' };
  if (rows.length > 1) return { error: 'More than one source has that title; use its id.' };
  return { success: true, source: { id: rows[0]!.id, title: rows[0]!.title, group: rows[0]!.group_name, active: rows[0]!.is_active } };
}

async function setDiscoverItemState(db: Pool, args: Record<string, unknown>): Promise<unknown> {
  const ref = str(args['itemId']);
  const state = oneOf(args['state'], DISCOVER_STATES);
  if (ref === undefined || state === undefined) return { error: 'itemId and a valid state are needed.' };
  const stamp = state === 'to-review'
    ? `, metadata = metadata || jsonb_build_object('restoredAt', to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))`
    : state === 'shelved' ? `, metadata = metadata || jsonb_build_object('shelvedAt', to_char(now(), 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))` : '';
  const { rows } = await db.query<{ id: string; title: string; workflow_state: string }>(
    `UPDATE content_items SET workflow_state = ${workflowStateSql('$1::text')}${stamp}
      WHERE source = 'discovered-article' AND (id::text = $2 OR rtrim(url, '/') = rtrim($2, '/'))
      RETURNING id::text, title, workflow_state`,
    [state, ref],
  );
  if (rows.length === 0) return { error: 'No Discover article with that id or URL.' };
  return {
    success: true,
    updated: rows.map((r) => ({
      id: r.id, title: r.title, state: r.workflow_state,
      ...(r.workflow_state !== state && { note: 'Already posted to LinkedIn or Bluesky, so it stays in Published.' }),
    })),
  };
}

// ── Sparks ───────────────────────────────────────────────────────────────────

async function updateSpark(db: Pool, args: Record<string, unknown>, sessionId?: string): Promise<unknown> {
  const id = str(args['sparkId']);
  const body = str(args['body']);
  const tags = Array.isArray(args['tags']) ? (args['tags'] as unknown[]).filter((t): t is string => typeof t === 'string' && t.trim() !== '').map((t) => t.trim()) : null;
  if (id === undefined || (body === undefined && tags === null)) return { error: 'sparkId and a new body or tags are needed.' };
  if (body !== undefined && typeof args['expectedBody'] !== 'string') return { error: 'Read the Spark and provide its current expectedBody before editing.' };
  if (sessionId && !(await listSparks(db, { id }, { sessionId })).length) return { error: 'Spark not found in the available context.' };
  const saved = await saveSpark(db, id, { ...(body !== undefined && { body }), ...(tags && { tags }),
    ...(typeof args['expectedBody'] === 'string' && { expectedBody: args['expectedBody'] }) });
  return { success: true, spark: { id: saved.id, body: saved.body, tags: saved.tags } };
}

// ── Projects ─────────────────────────────────────────────────────────────────

async function resolveProjectId(db: Pool, ref: string): Promise<string | null> {
  const { rows } = await db.query<{ id: string }>(`SELECT id FROM projects WHERE id = $1 OR lower(name) = lower($1) ORDER BY (id = $1) DESC LIMIT 1`, [ref]);
  return rows[0]?.id ?? null;
}

function cleanTags(v: unknown): string[] | null {
  return Array.isArray(v) ? [...new Set((v as unknown[]).filter((t): t is string => typeof t === 'string' && t.trim() !== '').map((t) => t.trim()))] : null;
}

async function createProject(db: Pool, args: Record<string, unknown>): Promise<unknown> {
  const projectType = oneOf(args['projectType'], PROJECT_TYPES);
  if (args['projectType'] !== undefined && projectType === undefined) {
    console.warn('[AssetTools] Invalid project work type on create');
    return { error: `projectType must be one of: ${PROJECT_TYPES.join(', ')}.` };
  }
  const name = str(args['name']);
  if (name === undefined) return { error: 'name is required.' };
  if (await resolveProjectId(db, name) !== null) return { error: `A workstream called "${name}" already exists; use update_project.` };
  const slug = (str(args['id']) ?? name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, MAX_PROJECT_ID_CHARS);
  const id = slug !== '' && await resolveProjectId(db, slug) === null ? slug : randomUUID();
  const tags = cleanTags(args['tags']) ?? [];
  const relations = await relationsFromArgs(db, args, projectType ?? 'project');
  if ('error' in relations) return relations;
  await db.query(
    `INSERT INTO projects (id, name, colour, category, priority, project_type, description, goal, role, ownership, lifecycle_state, importance, expected_outputs, gitlab_paths, github_repos, links, tags)
     VALUES ($1, $2, 'gray', $3, $4, $9, $5, $6, '', '', 'active', $7, '{}', '{}', '{}', '[]', $8)`,
    [id, name, oneOf(args['category'], PROJECT_CATEGORIES) ?? 'work', oneOf(args['priority'], PROJECT_PRIORITIES) ?? 'medium',
      str(args['description']) ?? '', str(args['goal']) ?? '', oneOf(args['importance'], PROJECT_IMPORTANCE) ?? 'normal', tags, projectType ?? 'project'],
  );
  try {
    await syncProjectTag(db, id, null);
    await saveProjectRelations(db, id, relations.input);
  } catch (error) {
    await db.query('DELETE FROM tags WHERE project_id = $1', [id]);
    await db.query('DELETE FROM projects WHERE id = $1', [id]);
    return { error: error instanceof Error ? error.message : 'The workstream links could not be saved.', outcomeUnknown: true };
  }
  return { success: true, project: { id, name, projectType: projectType ?? 'project' }, url: `${env.FRONTEND_BASE_URL}/projects` };
}

async function updateProject(db: Pool, args: Record<string, unknown>): Promise<unknown> {
  const projectType = oneOf(args['projectType'], PROJECT_TYPES);
  if (args['projectType'] !== undefined && projectType === undefined) {
    console.warn('[AssetTools] Invalid project work type on update');
    return { error: `projectType must be one of: ${PROJECT_TYPES.join(', ')}.` };
  }
  const ref = str(args['projectId']);
  const id = ref === undefined ? null : await resolveProjectId(db, ref);
  if (id === null) return { error: 'Workstream not found. Use the id from the workstream catalogue.' };
  const sets: string[] = [];
  const vals: unknown[] = [];
  const set = (col: string, v: unknown): void => { if (v !== undefined && v !== null) { vals.push(v); sets.push(`${col} = $${vals.length.toString()}`); } };
  set('name', str(args['name']));
  set('description', typeof args['description'] === 'string' ? args['description'].trim() : undefined);
  set('goal', typeof args['goal'] === 'string' ? args['goal'].trim() : undefined);
  set('project_type', projectType);
  set('category', oneOf(args['category'], PROJECT_CATEGORIES));
  set('priority', oneOf(args['priority'], PROJECT_PRIORITIES));
  set('importance', oneOf(args['importance'], PROJECT_IMPORTANCE));
  set('lifecycle_state', oneOf(args['lifecycleState'], PROJECT_LIFECYCLE));
  set('tags', cleanTags(args['tags']));
  const currentType = (await db.query<{ project_type: string }>('SELECT project_type FROM projects WHERE id = $1', [id])).rows[0]?.project_type ?? 'project';
  const relations = await relationsFromArgs(db, args, projectType ?? currentType);
  if ('error' in relations) return relations;
  if (sets.length === 0 && relations.changed.length === 0) return { error: 'Nothing to change.' };
  if (sets.length > 0) {
    vals.push(id);
    await db.query(`UPDATE projects SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${vals.length.toString()}`, vals);
    if (str(args['name']) !== undefined) await syncProjectTag(db, id, undefined);
    if (projectType !== undefined) await reconcileOfferingLinks(db, id);
  }
  try { await saveProjectRelations(db, id, relations.input); }
  catch (error) { return { error: error instanceof Error ? error.message : 'The workstream links could not be saved.', changedBeforeError: sets.map((s) => s.split(' = ')[0]), outcomeUnknown: true }; }
  const { rows } = await db.query<{ id: string; name: string; project_type: string }>('SELECT id, name, project_type FROM projects WHERE id = $1', [id]);
  return { success: true, project: rows[0], changed: [...sets.map((s) => s.split(' = ')[0]), ...relations.changed] };
}

/** Converts Athena's company/offering arguments into validated relation changes. */
async function relationsFromArgs(db: Pool, args: Record<string, unknown>, projectType: string): Promise<{ input: ProjectRelationsInput; changed: string[] } | { error: string }> {
  const input: ProjectRelationsInput = {};
  const changed: string[] = [];
  try {
    if (typeof args['clientCompany'] === 'string') {
      const ref = args['clientCompany'].trim();
      input.clientCompanyId = ref === '' ? null : (await resolveCompanyRefs(db, [ref]))[0] ?? null;
      changed.push('client');
    }
    if (Array.isArray(args['partnerCompanies'])) {
      input.partnerCompanyIds = await resolveCompanyRefs(db, (args['partnerCompanies'] as unknown[]).filter((v): v is string => typeof v === 'string'));
      changed.push('partners');
    }
  } catch (error) { return { error: error instanceof Error ? error.message : 'Company not found.' }; }
  if (typeof args['offering'] === 'string') {
    const ref = args['offering'].trim();
    if (ref === '') input.offeringLink = null;
    else {
      const offeringId = await resolveProjectId(db, ref);
      if (offeringId === null) return { error: `Offering "${ref}" was not found. Create it with create_project and projectType offering first.` };
      const relation = oneOf(args['offeringRelation'], ['sells', 'related'] as const) ?? (projectType === 'opportunity' ? 'sells' : 'related');
      input.offeringLink = { offeringId, relation };
    }
    changed.push('offering');
  }
  return { input, changed };
}

// ── Notes ────────────────────────────────────────────────────────────────────

async function updateNote(db: Pool, args: Record<string, unknown>, openNoteId?: string): Promise<unknown> {
  const id = str(args['noteId']);
  if (id === undefined) return { error: 'noteId is required.' };
  if (id === openNoteId) return { error: 'That note is open beside the chat: use propose_note_edit to apply the requested change through its protected live editor.' };
  const content = typeof args['content'] === 'string' && args['content'].trim() !== '' ? args['content'] : undefined;
  const title = str(args['title']);
  const projectRef = str(args['projectId']);
  if (content === undefined && title === undefined && projectRef === undefined) return { error: 'Give content, a title or a projectId to change.' };
  const projectId = projectRef === undefined ? undefined : await resolveProjectId(db, projectRef);
  if (projectId === null) return { error: 'Workstream not found.' };

  const { writeNote } = await import('../services/noteVersionService.js');
  const { scheduleNoteIndexing } = await import('../services/noteIndexing.js');
  const { rows } = await db.query<{ content: string; revision: number; updated_at: Date }>(`SELECT content, revision, updated_at FROM notes WHERE id::text = $1 AND status = 'active'`, [id]);
  const row = rows[0];
  if (row === undefined) return { error: 'Note not found or archived.' };
  if (args.expectedUpdatedAt !== undefined && args.expectedUpdatedAt !== row.updated_at.toISOString()) return { error: 'The note changed since it was read. The draft was not saved.' };
  let wrapper: Record<string, unknown> = {};
  try { wrapper = JSON.parse(row.content) as Record<string, unknown>; } catch { wrapper = {}; }

  const mode = args['mode'] === 'replace' ? 'replace' : 'append';
  const script = content !== undefined && wrapper['contentType'] === 'script';
  let incoming: unknown[] = content === undefined ? [] : textToBlocks(content);
  if (script) {
    try {
      const { scriptNoteBlocks, scriptSectionMarkdown } = await import('../utils/scriptNoteContent.js');
      incoming = scriptNoteBlocks(textToBlocks(scriptSectionMarkdown(content)));
    } catch (error) {
      return { error: `Script not changed: ${error instanceof Error ? error.message : 'Invalid delivery annotations.'}` };
    }
  }
  let note;
  if (content !== undefined && mode === 'append' && title === undefined && projectId === undefined) {
    note = await writeNote(db, id, { appendBlocks: incoming });
  } else {
    // Keep the current text in the note's history before Athena rewrites it.
    const protectedNote = mode === 'replace' && content !== undefined
      ? await writeNote(db, id, { content: row.content, expectedRevision: row.revision, protect: true })
      : { revision: row.revision };
    let blocks: unknown[] = [];
    try { blocks = JSON.parse(typeof wrapper['contentJson'] === 'string' ? wrapper['contentJson'] : '[]') as unknown[]; } catch { blocks = []; }
    if (content !== undefined) blocks = mode === 'replace' ? incoming : [...blocks, ...incoming];
    const next = { ...wrapper, ...(title !== undefined ? { title } : {}), contentJson: JSON.stringify(blocks) };
    note = await writeNote(db, id, {
      content: JSON.stringify(next), expectedRevision: protectedNote.revision,
      ...(projectId !== undefined ? { projectId } : {}),
    });
  }
  scheduleNoteIndexing(db, note);
  return { success: true, note: { id, title: title ?? wrapper['title'], url: `${env.FRONTEND_BASE_URL}/think?noteId=${id}` }, mode: content === undefined ? 'metadata' : mode };
}

// ── Diagrams ─────────────────────────────────────────────────────────────────

interface NodeSpec {
  key: string; label: string; description?: string; kind: typeof NODE_KINDS[number]; colour: string; footnote: boolean;
  /** AI flow: lane key, label or id. */
  lane?: string;
  flow?: AiFlowStep;
  /** Colour from the step type rather than a named colour. */
  stepStyle?: boolean;
  /** A library icon already uploaded to the diagram (set by resolveLibraryRefs, never by the model). */
  assetId?: string;
}
interface EdgeSpec { from: string; to: string; label: string; dashed: boolean; flow?: AiFlowEdge }
export interface LaneSpec { key: string; label: string; owner?: string; description?: string }

// AI flow values are trimmed and clipped to the validator's limits so a long model answer never fails the save.
const record = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : {});
const flowText = (v: unknown): string | undefined => str(v)?.slice(0, DIAGRAM_LIMITS.maxFlowTextChars);
const flowList = (v: unknown): string[] | undefined => {
  const items = (Array.isArray(v) ? v : [v]).flatMap((x) => { const s = str(x); return s === undefined ? [] : [s.slice(0, DIAGRAM_LIMITS.maxFlowListItemChars)]; })
    .slice(0, DIAGRAM_LIMITS.maxFlowListItems);
  return items.length > 0 ? items : undefined;
};
const flag = (v: unknown): boolean | undefined => (typeof v === 'boolean' ? v : undefined);
/** 0–1; a percentage (e.g. 85) is converted. */
const threshold = (v: unknown): number | undefined => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return undefined;
  const t = v > 1 && v <= PERCENTAGE_MAX ? v / PERCENTAGE_MAX : v;
  return t <= 1 ? t : undefined;
};
/** Merges defined incoming values over existing ones; undefined when nothing is left. */
function merged<T extends object>(existing: T | undefined, incoming: { [K in keyof T]?: T[K] | undefined }): T | undefined {
  const out: Record<string, unknown> = { ...existing };
  for (const [k, v] of Object.entries(incoming)) if (v !== undefined) out[k] = v;
  return Object.keys(out).length > 0 ? out as T : undefined;
}

function flowStepFrom(n: Record<string, unknown>, existing?: AiFlowStep): AiFlowStep | undefined {
  const stepType = oneOf(currentStepType(n['stepType']), AI_FLOW_STEP_TYPES) ?? existing?.stepType;
  if (stepType === undefined) return undefined;
  const a = record(n['agent']);
  const c = record(n['controls']);
  const o = record(n['operations']);
  const agent = merged<AiFlowAgent>(existing?.agent, {
    role: flowText(a['role']), mode: oneOf(a['mode'], AI_AGENT_MODES), assertion: oneOf(a['assertion'], AI_ASSERTION_LEVELS),
    orchestrator: flowText(a['orchestrator']), tools: flowList(a['tools']), knowledge: flowList(a['knowledge']),
    guardrails: flowList(a['guardrails']), escalationPath: flowText(a['escalationPath']), decisionBoundary: flowText(a['decisionBoundary']),
    confidenceThreshold: threshold(a['confidenceThreshold']), memory: oneOf(a['memory'], AI_MEMORY_SCOPES),
    model: flowText(a['model']), promptVersion: flowText(a['promptVersion']),
  });
  const controls = merged<AiFlowControls>(existing?.controls, {
    sensitivity: oneOf(c['sensitivity'], DATA_SENSITIVITIES), authRequired: flag(c['authRequired']), authModel: flowText(c['authModel']),
    auditLogging: flag(c['auditLogging']), humanApproval: flag(c['humanApproval']), regulatoryTags: flowList(c['regulatoryTags']),
  });
  const operations = merged<AiFlowOperations>(existing?.operations, {
    volume: oneOf(o['volume'], AI_FLOW_VOLUMES), sla: flowText(o['sla']), failureHandling: flowText(o['failureHandling']), monitoring: flowText(o['monitoring']),
  });
  const gate = stepType === 'decision_gate' ? gateFrom(record(n['gate']), existing?.gate) : undefined;
  const step = merged<AiFlowStep>({ ...existing, stepType }, {
    state: oneOf(n['state'], AI_FLOW_STATES), actor: flowText(n['actor']),
    systems: flowList(n['systems']), dataIn: flowList(n['dataIn']), dataOut: flowList(n['dataOut']), agent, controls, operations, gate,
  });
  if (step !== undefined && stepType !== 'decision_gate') delete step.gate;
  return step;
}

function gateFrom(g: Record<string, unknown>, existing?: AiFlowGate): AiFlowGate {
  const d = record(g['delegation']);
  const a = record(g['acceptance']);
  const s = record(g['shared']);
  const delegation = merged<AiFlowGateDelegation>(existing?.delegation, {
    permittedWork: flowText(d['permittedWork']), authorityLimits: flowText(d['authorityLimits']), requiredInputs: flowList(d['requiredInputs']),
    obligations: flowList(d['obligations']), approvalConditions: flowText(d['approvalConditions']), evidence: flowList(d['evidence']),
    onFail: oneOf(d['onFail'], AI_GATE_DELEGATION_FAILURES),
  });
  const acceptance = merged<AiFlowGateAcceptance>(existing?.acceptance, {
    requiredOutputs: flowList(a['requiredOutputs']), validationCriteria: flowText(a['validationCriteria']), uncertaintyHandling: flowText(a['uncertaintyHandling']),
    humanReviewConditions: flowText(a['humanReviewConditions']), evidence: flowList(a['evidence']), onFail: oneOf(a['onFail'], AI_GATE_ACCEPTANCE_FAILURES),
  });
  const shared = merged<AiFlowGateShared>(existing?.shared, {
    accountableOwner: flowText(s['accountableOwner']), controlRefs: flowList(s['controlRefs']), enforcedBy: flowText(s['enforcedBy']),
    overrideAuthority: flowText(s['overrideAuthority']), pendingBehaviour: flowText(s['pendingBehaviour']), recordRequirements: flowList(s['recordRequirements']),
  });
  return merged<AiFlowGate>({ ...existing, gateKind: oneOf(g['gateKind'], AI_GATE_KINDS) ?? existing?.gateKind ?? 'delegation_acceptance' }, { delegation, acceptance, shared })!;
}

/** Connector metadata; in an AI flow an untyped connector is the primary flow. */
function flowEdgeFrom(e: Record<string, unknown>, aiFlow: boolean, existing?: AiFlowEdge): AiFlowEdge | undefined {
  const rest = {
    interaction: oneOf(e['interaction'], AI_FLOW_INTERACTIONS), payload: flowText(e['payload']),
    sensitivity: oneOf(e['sensitivity'], DATA_SENSITIVITIES), auth: flowText(e['auth']), condition: flowText(e['condition']),
    gateEvaluation: oneOf(e['gateEvaluation'], AI_GATE_EVALUATIONS), gateOutcome: oneOf(e['gateOutcome'], AI_GATE_OUTCOMES),
  };
  const edgeType = oneOf(e['edgeType'], AI_FLOW_EDGE_TYPES) ?? existing?.edgeType
    ?? (aiFlow || Object.values(rest).some((v) => v !== undefined) ? 'primary_flow' : undefined);
  return edgeType === undefined ? undefined : merged<AiFlowEdge>({ ...existing, edgeType }, rest);
}

function laneSpecs(v: unknown): LaneSpec[] {
  return (Array.isArray(v) ? v as unknown[] : []).flatMap((raw) => {
    const l = record(raw);
    const label = str(l['label']);
    if (label === undefined) return [];
    const owner = flowText(l['owner']);
    const description = str(l['description'])?.slice(0, MAX_LANE_DESCRIPTION_CHARS);
    return [{ key: str(l['key']) ?? label, label, ...(owner !== undefined ? { owner } : {}), ...(description !== undefined ? { description } : {}) }];
  });
}

function nodeSpecs(v: unknown): NodeSpec[] {
  return (Array.isArray(v) ? v as Array<Record<string, unknown>> : []).flatMap((n) => {
    const label = str(n['label']);
    if (label === undefined) return [];
    const description = str(n['description']);
    const flow = flowStepFrom(n);
    const colour = oneOf(n['colour'], COLOUR_NAMES);
    const lane = str(n['lane']);
    const assetId = str(n[RESOLVED_ASSET]);
    return [{
      key: str(n['key']) ?? label, label, ...(description !== undefined ? { description } : {}),
      kind: oneOf(n['kind'], NODE_KINDS) ?? (flow !== undefined ? STEP_STYLES[flow.stepType].kind : 'process'),
      colour: colour ?? 'grey', footnote: n['footnote'] === true,
      ...(lane !== undefined ? { lane } : {}),
      ...(flow !== undefined ? { flow, ...(colour === undefined ? { stepStyle: true } : {}) } : {}),
      ...(assetId !== undefined ? { assetId } : {}),
    }];
  });
}

function edgeSpecs(v: unknown, aiFlow = false): EdgeSpec[] {
  return (Array.isArray(v) ? v as Array<Record<string, unknown>> : []).flatMap((e) => {
    const from = str(e['from']);
    const to = str(e['to']);
    if (from === undefined || to === undefined) return [];
    const flow = flowEdgeFrom(e, aiFlow);
    const dashed = typeof e['dashed'] === 'boolean' ? e['dashed'] : flow !== undefined && EDGE_STYLES[flow.edgeType].dashed;
    return [{ from, to, label: str(e['label']) ?? '', dashed, ...(flow !== undefined ? { flow } : {}) }];
  });
}

function makeNode(spec: NodeSpec, x: number, y: number): DiagramNode {
  if (spec.assetId !== undefined) {
    const size = iconShapeSize(spec.label);
    return {
      id: randomUUID(), kind: 'image', label: spec.label, ...(spec.description !== undefined ? { description: spec.description } : {}),
      x, y, width: size.width, height: size.height, parentId: null, fill: 'none', stroke: 'none',
      textColor: '#161616', fontSize: 16, assetId: spec.assetId, ...(spec.flow !== undefined ? { flow: spec.flow } : {}),
    };
  }
  const style = spec.flow !== undefined ? STEP_STYLES[spec.flow.stepType] : undefined;
  const size = style !== undefined && style.kind === spec.kind ? style : NODE_SIZE[spec.kind];
  const colour = style !== undefined && spec.stepStyle === true ? style : DIAGRAM_COLOURS[spec.colour] ?? DIAGRAM_COLOURS['grey']!;
  return {
    id: randomUUID(), kind: spec.kind as DiagramKind, label: spec.label, ...(spec.description !== undefined ? { description: spec.description } : {}),
    x, y, width: size.width, height: size.height, parentId: null, fill: colour.fill, stroke: colour.stroke,
    textColor: '#161616', fontSize: 16, assetId: null, ...(spec.flow !== undefined ? { flow: spec.flow } : {}),
  };
}

function makeEdge(sourceId: string, targetId: string, spec: EdgeSpec): DiagramEdge {
  return {
    id: randomUUID(), sourceId, targetId, sourcePort: 'right', targetPort: 'left', route: 'orthogonal', waypoints: [],
    label: spec.label, stroke: spec.flow !== undefined ? EDGE_STYLES[spec.flow.edgeType].stroke : '#525252', dashed: spec.dashed, arrows: 'end',
    ...(spec.flow !== undefined ? { flow: spec.flow } : {}),
  };
}

function makeLane(spec: LaneSpec, order: number): DiagramNode {
  return {
    id: randomUUID(), kind: 'swimlane', label: spec.label, x: 0, y: 0, width: 560, height: 180, parentId: null,
    fill: '#ffffff', stroke: '#525252', textColor: '#161616', fontSize: 18, assetId: null,
    lane: { order, ...(spec.owner !== undefined ? { owner: spec.owner } : {}), ...(spec.description !== undefined ? { description: spec.description } : {}) },
  };
}

/** Finds a lane by key (this call), id or label (case-insensitive). */
function findLane(doc: DiagramDocument, ref: string, keys: Map<string, string>): DiagramNode | undefined {
  const id = keys.get(ref.toLowerCase()) ?? ref;
  const lanes = doc.nodes.filter((n) => n.kind === 'swimlane');
  return lanes.find((n) => n.id === id) ?? lanes.find((n) => n.label.trim().toLowerCase() === ref.trim().toLowerCase());
}

/**
 * Adds lanes, steps (placed in their lanes) and connectors to an AI flow, then
 * lays it out as swimlanes. Steps whose lane can't be found stay outside lanes.
 */
export function addToAiFlow(doc: DiagramDocument, lanes: LaneSpec[], nodes: NodeSpec[], edges: EdgeSpec[]): { doc: DiagramDocument; problems: string[] } {
  const firstOrder = nextLaneOrder(doc);
  const laneKeys = new Map<string, string>();
  const newLanes = lanes.map((spec, i) => {
    const lane = makeLane(spec, firstOrder + i);
    laneKeys.set(spec.key.toLowerCase(), lane.id);
    return lane;
  });
  const withLanes: DiagramDocument = { ...doc, diagramType: 'ai-flow', nodes: [...doc.nodes, ...newLanes] };
  const added = addToDiagram(withLanes, nodes, edges);
  const problems = [...added.problems];
  const offset = added.doc.nodes.length - nodes.length;
  nodes.forEach((spec, i) => {
    const node = added.doc.nodes[offset + i]!;
    if (spec.lane === undefined) {
      if (newLanes.length > 0 || doc.nodes.some((n) => n.kind === 'swimlane')) problems.push(`Step "${spec.label}" has no lane.`);
      return;
    }
    const lane = findLane(added.doc, spec.lane, laneKeys);
    if (lane === undefined) problems.push(`Lane "${spec.lane}" not found; "${spec.label}" is outside the lanes.`);
    else node.parentId = lane.id;
  });
  return { doc: layoutAiFlow(added.doc), problems };
}

/** Advisory governance gaps for the tool result. */
function governanceSummary(doc: DiagramDocument): Record<string, unknown> {
  const findings = checkAiFlow(doc);
  const count = (s: string): number => findings.filter((f) => f.severity === s).length;
  return {
    high: count('high'), warnings: count('warning'), info: count('info'),
    top: findings.slice(0, MAX_GOVERNANCE_FINDINGS).map((f) => `${f.severity}: ${f.message}`),
    ...(findings.length > MAX_GOVERNANCE_FINDINGS ? { more: findings.length - MAX_GOVERNANCE_FINDINGS } : {}),
    note: 'Advisory checks for governance details not recorded on the diagram. Tell the user about the high ones and ask for the missing details; do not invent controls to clear them.',
  };
}

/** Feedback loops do not participate in longest-path ranking. */
export function layoutColumns(keys: string[], edges: Array<{ from: string; to: string }>): Map<string, number> {
  return rankFlowNodes(keys, edges);
}

/** Finds a shape by id, or by label (case-insensitive) when unambiguous. */
function findNode(doc: DiagramDocument, ref: string, extra: Map<string, string> = new Map()): DiagramNode | string {
  const byKey = extra.get(ref) ?? extra.get(ref.toLowerCase());
  if (byKey !== undefined) return doc.nodes.find((n) => n.id === byKey) ?? `Shape "${ref}" not found.`;
  const byId = doc.nodes.find((n) => n.id === ref);
  if (byId !== undefined) return byId;
  const byLabel = doc.nodes.filter((n) => n.label.trim().toLowerCase() === ref.trim().toLowerCase());
  if (byLabel.length === 1) return byLabel[0]!;
  return byLabel.length > 1 ? `More than one shape is labelled "${ref}"; use its id.` : `Shape "${ref}" not found.`;
}

function legendFrom(v: unknown, existing: DiagramDocument['legend']): DiagramDocument['legend'] {
  if (!Array.isArray(v)) return existing;
  const entries = (v as Array<Record<string, unknown>>).flatMap((e) => {
    const colour = oneOf(e['colour'], COLOUR_NAMES);
    const label = str(e['label']);
    return colour === undefined || label === undefined ? [] : [{ colour: DIAGRAM_COLOURS[colour]!.stroke, label }];
  });
  return { visible: entries.length > 0, position: existing?.position ?? 'top-right', entries };
}

/** Adds shapes (placed to the right of anything already there) and connectors to a document. */
export function addToDiagram(doc: DiagramDocument, nodes: NodeSpec[], edges: EdgeSpec[]): { doc: DiagramDocument; problems: string[] } {
  const problems: string[] = [];
  const startX = doc.nodes.length === 0 ? LAYOUT.left : Math.max(...doc.nodes.map((n) => n.x + n.width)) + LAYOUT.gap;
  const keyToId = new Map<string, string>();
  const added: DiagramNode[] = [];
  for (const spec of nodes) {
    const node = makeNode(spec, startX, LAYOUT.top);
    keyToId.set(spec.key.toLowerCase(), node.id);
    added.push(node);
  }
  const next: DiagramDocument = { ...doc, nodes: [...doc.nodes, ...added], edges: [...doc.edges], footnotes: [...(doc.footnotes ?? [])] };
  nodes.forEach((spec, i) => {
    if (spec.footnote) next.footnotes!.push({ id: randomUUID(), targetId: added[i]!.id, source: 'description' });
  });
  for (const e of edges) {
    const from = findNode(next, e.from, keyToId);
    const to = findNode(next, e.to, keyToId);
    if (typeof from === 'string' || typeof to === 'string') { problems.push(typeof from === 'string' ? from : to as string); continue; }
    next.edges.push(makeEdge(from.id, to.id, e));
  }
  if (next.footnotes!.length === 0) delete next.footnotes;
  if (added.length === 0) return { doc: next, problems };
  const addedIds = new Set(added.map(node => node.id));
  const placed = layoutGeneralDiagram({ ...next, nodes: added,
    edges: next.edges.filter(edge => addedIds.has(edge.sourceId) && addedIds.has(edge.targetId)) }, { x: startX, y: LAYOUT.top });
  const placedEdges = new Map(placed.edges.map(edge => [edge.id, edge]));
  return { doc: { ...next, nodes: [...doc.nodes, ...placed.nodes],
    edges: next.edges.map(edge => placedEdges.get(edge.id) ?? edge) }, problems };
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : undefined);

/** The editor's Tidy (the engine Ariadne draws with); a page it cannot read as a grid falls back to plain columns. */
function tidyOrColumns(doc: DiagramDocument): DiagramDocument {
  try { return tidyDiagram(doc, { origin: { x: LAYOUT.left, y: LAYOUT.top } }); }
  catch (err) {
    if (err instanceof ValidationError) return layoutGeneralDiagram(doc);
    throw err;
  }
}

/** Adds a copied library item to a page: at x/y, or to the right of the page's shapes. Its legend is used when the page has none. */
function placeFragment(doc: DiagramDocument, fragment: DiagramDocument, x: number | undefined, y: number | undefined): DiagramDocument {
  if (fragment.nodes.length === 0) return doc;
  const minX = Math.min(...fragment.nodes.map(n => n.x));
  const minY = Math.min(...fragment.nodes.map(n => n.y));
  const left = x ?? (doc.nodes.length === 0 ? minX : Math.max(...doc.nodes.map(n => n.x + n.width)) + LAYOUT.gap);
  const top = y ?? (doc.nodes.length === 0 ? minY : LAYOUT.top);
  const dx = left - minX;
  const dy = top - minY;
  const footnotes = [...(doc.footnotes ?? []), ...(fragment.footnotes ?? [])];
  return {
    ...doc,
    nodes: [...doc.nodes, ...fragment.nodes.map(n => ({ ...n, x: n.x + dx, y: n.y + dy }))],
    edges: [...doc.edges, ...fragment.edges.map(e => ({ ...e, waypoints: e.waypoints.map(p => ({ x: p.x + dx, y: p.y + dy })) }))],
    ...(footnotes.length > 0 ? { footnotes } : {}),
    ...(doc.legend === undefined && fragment.legend !== undefined ? { legend: fragment.legend } : {}),
  };
}

/**
 * Resolves icon and library references in diagram arguments for one diagram: uploads icons and copies library items
 * (with their images) into it. Returns a copy of the arguments for applyDiagramUpdate; stored proposals keep the
 * unresolved arguments, so each preview resolves afresh.
 */
export async function resolveLibraryRefs(canvasId: string, args: Record<string, unknown>): Promise<{ args: Record<string, unknown>; problems: string[] }> {
  const problems: string[] = [];
  const out: Record<string, unknown> = { ...args };
  const nodeKey = Array.isArray(args['addNodes']) ? 'addNodes' : Array.isArray(args['nodes']) ? 'nodes' : null;
  const iconsWanted = nodeKey !== null && (args[nodeKey] as unknown[]).some(n => str(record(n)['icon']) !== undefined);
  const itemsWanted = Array.isArray(args['insertItems']) && args['insertItems'].length > 0;
  const strip = (v: unknown): Record<string, unknown> => { const copy = { ...record(v) }; delete copy[RESOLVED_ASSET]; delete copy[RESOLVED_DOCUMENT]; return copy; };
  if (nodeKey !== null) out[nodeKey] = (args[nodeKey] as unknown[]).map(strip);
  if (Array.isArray(args['insertItems'])) out['insertItems'] = (args['insertItems'] as unknown[]).slice(0, MAX_INSERT_ITEMS).map(strip);
  if (!iconsWanted && !itemsWanted) return { args: out, problems };
  const library = await import('../services/diagramLibrary.js');
  if (nodeKey !== null) {
    for (const node of out[nodeKey] as Array<Record<string, unknown>>) {
      const ref = str(node['icon']);
      if (ref === undefined) continue;
      const icon = await library.findIcon(ref);
      if (typeof icon === 'string') { problems.push(icon); continue; }
      node[RESOLVED_ASSET] = await library.iconAsset(canvasId, icon);
    }
  }
  for (const entry of (out['insertItems'] ?? []) as Array<Record<string, unknown>>) {
    const ref = str(entry['item']);
    if (ref === undefined) { problems.push('Each insertItems entry needs an item.'); continue; }
    try { entry[RESOLVED_DOCUMENT] = (await library.instantiateLibraryItem(canvasId, ref)).document; }
    catch (err) {
      const { NotFoundError, ValidationError } = await import('../types/errors.js');
      if (err instanceof NotFoundError || err instanceof ValidationError) problems.push(`Library item "${ref}": ${err.message}`);
      else throw err;
    }
  }
  return { args: out, problems };
}

async function searchDiagramLibrary(args: Record<string, unknown>): Promise<unknown> {
  const query = str(args['query']) ?? '';
  const kind = oneOf(args['kind'], ['icon', 'shape', 'template', 'all'] as const) ?? 'all';
  const { listLibraryItems, searchIcons, withoutDocument } = await import('../services/diagramLibrary.js');
  const icons = kind === 'icon' || kind === 'all' ? await searchIcons(query, kind === 'icon' ? LIBRARY_SEARCH_LIMIT : LIBRARY_SEARCH_LIMIT_MIXED) : [];
  const items = kind === 'icon' ? [] : await listLibraryItems({ kind: kind === 'all' ? undefined : kind, query });
  return {
    icons: icons.map(i => ({ icon: i.id, name: i.name, family: i.family, category: i.category })),
    items: items.slice(0, LIBRARY_SEARCH_LIMIT).map(withoutDocument),
    note: icons.length === 0 && items.length === 0 ? 'Nothing matched. Try fewer or broader words.'
      : 'Icons go in a shape\'s icon; shapes and templates go in update_diagram insertItems or create_diagram template.',
  };
}

async function createDiagram(db: Pool, args: Record<string, unknown>): Promise<unknown> {
  const title = str(args['title']);
  const templateRef = str(args['template']);
  if (title === undefined || (nodeSpecs(args['nodes']).length === 0 && templateRef === undefined)) return { error: 'A title and at least one shape or a template are needed.' };
  if (nodeSpecs(args['nodes']).length > MAX_DIAGRAM_NODES) return { error: `At most ${MAX_DIAGRAM_NODES.toString()} shapes per call.` };
  const projectRef = str(args['projectId']);
  const project = projectRef === undefined ? null : await resolveProjectId(db, projectRef);
  const { createCanvas, updateCanvas } = await import('../services/canvasService.js');
  const { getDiagram, saveDiagram } = await import('../services/diagramService.js');
  const { emptyDiagram } = await import('../types/diagram.js');
  let template: DiagramDocument | undefined;
  if (templateRef !== undefined) {
    const { getLibraryItem } = await import('../services/diagramLibrary.js');
    const { NotFoundError, ValidationError } = await import('../types/errors.js');
    try { template = (await getLibraryItem(templateRef)).document; }
    catch (err) {
      if (err instanceof NotFoundError || err instanceof ValidationError) return { error: `Template "${templateRef}": ${err.message}` };
      throw err;
    }
  }
  const lanes = laneSpecs(args['lanes']);
  const aiFlow = args['diagramType'] === 'ai-flow' || template?.diagramType === 'ai-flow' || (args['diagramType'] !== 'general' && lanes.length > 0);
  const build = (input: Record<string, unknown>, fragment: DiagramDocument | undefined): { doc: DiagramDocument; problems: string[] } => {
    const nodes = nodeSpecs(input['nodes']);
    const edges = edgeSpecs(input['edges'], aiFlow);
    let base = emptyDiagram();
    if (fragment !== undefined) base = placeFragment(fragment.diagramType !== undefined ? { ...base, diagramType: fragment.diagramType } : base, fragment, LAYOUT.left, LAYOUT.top);
    if (nodes.length === 0 && edges.length === 0 && lanes.length === 0) return { doc: base, problems: [] };
    return aiFlow ? addToAiFlow(base, lanes, nodes, edges) : addToDiagram(base, nodes, edges);
  };
  if (lanes.length + nodeSpecs(args['nodes']).length > MAX_DIAGRAM_NODES) return { error: `At most ${MAX_DIAGRAM_NODES.toString()} lanes and shapes per call.` };
  // Check the shapes and connectors before creating anything, so a bad request leaves no empty diagram behind.
  const dryRun = build(args, template);
  if (dryRun.problems.length) return { error: 'The diagram was not created because some requested elements could not be resolved.', problems: dryRun.problems };
  const legend = legendFrom(args['legend'], undefined);
  const canvas = await createCanvas({ title, canvasType: 'diagram', ...(project !== null ? { project } : {}) });
  const description = str(args['description']);
  if (description !== undefined) await updateCanvas(canvas.id, { description });
  const resolved = await resolveLibraryRefs(canvas.id, { nodes: args['nodes'], insertItems: templateRef !== undefined ? [{ item: templateRef }] : [] });
  const fragment = templateRef !== undefined ? record((resolved.args['insertItems'] as unknown[])[0])[RESOLVED_DOCUMENT] as DiagramDocument | undefined : undefined;
  const built = build({ ...args, nodes: resolved.args['nodes'] }, fragment);
  const doc = args['diagramType'] === 'whiteboard' ? { ...built.doc, diagramType: 'whiteboard' as const } : built.doc;
  const problems = built.problems;
  problems.unshift(...resolved.problems);
  const current = await getDiagram(canvas.id);
  const saved = await saveDiagram(canvas.id, { revision: current.revision, document: { ...doc, ...(legend !== undefined ? { legend } : {}) } });
  return {
    success: true, diagram: { id: canvas.id, title, revision: saved.revision, shapes: doc.nodes.length, connectors: doc.edges.length, ...(aiFlow ? { type: 'ai-flow', lanes: lanes.length } : {}) },
    url: `${env.FRONTEND_BASE_URL}/think?mapId=${canvas.id}`,
    ...(problems.length > 0 ? { problems } : {}),
    ...(aiFlow ? { governance: governanceSummary(doc) } : {}),
  };
}

/** Finds a connector by id, or by its source and target shapes. */
function findEdge(doc: DiagramDocument, u: Record<string, unknown>): DiagramEdge | string {
  const id = str(u['edge']);
  if (id !== undefined) return doc.edges.find((e) => e.id === id) ?? `Connector "${id}" not found.`;
  const fromRef = str(u['from']);
  const toRef = str(u['to']);
  if (fromRef === undefined || toRef === undefined) return 'Each connector update needs edge, or from and to.';
  const from = findNode(doc, fromRef);
  const to = findNode(doc, toRef);
  if (typeof from === 'string' || typeof to === 'string') return typeof from === 'string' ? from : to as string;
  const matches = doc.edges.filter((e) => e.sourceId === from.id && e.targetId === to.id);
  if (matches.length === 1) return matches[0]!;
  return matches.length > 1 ? `More than one connector runs from "${fromRef}" to "${toRef}"; use its id.` : `No connector from "${fromRef}" to "${toRef}".`;
}

/** A shape and everything nested inside it. */
function withNested(doc: DiagramDocument, id: string): Set<string> {
  const ids = new Set([id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const n of doc.nodes) if (n.parentId !== null && ids.has(n.parentId) && !ids.has(n.id)) { ids.add(n.id); grew = true; }
  }
  return ids;
}

/** Moves shapes (and their contents) by dx, dy; connectors wholly inside keep their bends, others re-route. */
function shiftShapes(doc: DiagramDocument, ids: ReadonlySet<string>, dx: number, dy: number): void {
  if (dx === 0 && dy === 0) return;
  for (const n of doc.nodes) if (ids.has(n.id)) { n.x += dx; n.y += dy; }
  for (const e of doc.edges) {
    if (e.waypoints.length === 0) continue;
    const inside = ids.has(e.sourceId) && ids.has(e.targetId);
    if (inside) e.waypoints = e.waypoints.map(p => ({ x: p.x + dx, y: p.y + dy }));
    else if (ids.has(e.sourceId) || ids.has(e.targetId)) e.waypoints = [];
  }
}

/** Resolves shape references, keeping only the outermost when a group and its contents are both named. */
function outermostShapes(doc: DiagramDocument, refs: unknown, problems: string[]): DiagramNode[] {
  const found = (Array.isArray(refs) ? refs : []).flatMap((ref) => {
    const node = typeof ref === 'string' ? findNode(doc, ref) : 'Each shape reference must be text.';
    if (typeof node === 'string') { problems.push(node); return []; }
    return [node];
  });
  const ids = new Set(found.map(n => n.id));
  const parentOf = new Map(doc.nodes.map(n => [n.id, n.parentId]));
  const nestedInSelection = (n: DiagramNode): boolean => {
    for (let p = n.parentId; p !== null && p !== undefined; p = parentOf.get(p) ?? null) if (ids.has(p)) return true;
    return false;
  };
  return [...new Map(found.map(n => [n.id, n])).values()].filter(n => !nestedInSelection(n));
}

function alignShapes(doc: DiagramDocument, shapes: DiagramNode[], mode: typeof ALIGN_MODES[number]): void {
  const left = Math.min(...shapes.map(n => n.x));
  const top = Math.min(...shapes.map(n => n.y));
  const right = Math.max(...shapes.map(n => n.x + n.width));
  const bottom = Math.max(...shapes.map(n => n.y + n.height));
  for (const n of shapes) {
    const dx = mode === 'left' ? left - n.x : mode === 'right' ? right - (n.x + n.width)
      : mode === 'center' ? (left + right) / 2 - (n.x + n.width / 2) : 0;
    const dy = mode === 'top' ? top - n.y : mode === 'bottom' ? bottom - (n.y + n.height)
      : mode === 'middle' ? (top + bottom) / 2 - (n.y + n.height / 2) : 0;
    shiftShapes(doc, withNested(doc, n.id), dx, dy);
  }
}

function distributeShapes(doc: DiagramDocument, shapes: DiagramNode[], axis: 'horizontal' | 'vertical'): void {
  const pos = (n: DiagramNode): number => axis === 'horizontal' ? n.x : n.y;
  const size = (n: DiagramNode): number => axis === 'horizontal' ? n.width : n.height;
  const sorted = [...shapes].sort((a, b) => pos(a) - pos(b));
  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;
  const gap = (pos(last) + size(last) - pos(first) - sorted.reduce((sum, n) => sum + size(n), 0)) / (sorted.length - 1);
  let cursor = pos(first);
  for (const n of sorted) {
    const d = cursor - pos(n);
    shiftShapes(doc, withNested(doc, n.id), axis === 'horizontal' ? d : 0, axis === 'vertical' ? d : 0);
    cursor += size(n) + gap;
  }
}

/** Applies update_diagram's changes to a copy of a document. */
export function applyDiagramUpdate(current: DiagramDocument, args: Record<string, unknown>): { doc: DiagramDocument; problems: string[] } {
  let doc: DiagramDocument = structuredClone(current);
  const problems: string[] = [];
  const type = args['diagramType'];
  if (type === 'ai-flow' || type === 'whiteboard') doc.diagramType = type;
  else if (type === 'general') delete doc.diagramType;
  let relayout = args['relayout'] === true;

  // Pages and layers first, so the rest of the call can refer to them by name.
  const addPages = (Array.isArray(args['addPages']) ? args['addPages'] as unknown[] : []).flatMap(p => str(record(p)['name']) ?? []);
  if (addPages.length > 0) {
    doc = ensurePages(doc);
    doc.pages = [...doc.pages!, ...addPages.map(name => ({ id: randomUUID(), name: name.slice(0, MAX_PAGE_NAME_CHARS) }))];
  }
  for (const u of Array.isArray(args['renamePages']) ? args['renamePages'] as unknown[] : []) {
    const ref = str(record(u)['page']);
    const name = str(record(u)['name']);
    const page = ref === undefined ? undefined : findPage(doc, ref);
    if (page === undefined || name === undefined) { problems.push(`Page "${ref ?? ''}" not found, or no new name given.`); continue; }
    page.name = name.slice(0, MAX_PAGE_NAME_CHARS);
  }
  for (const ref of Array.isArray(args['removePages']) ? args['removePages'] as unknown[] : []) {
    const page = typeof ref === 'string' ? findPage(doc, ref) : undefined;
    if (page === undefined) { problems.push(`Page "${String(ref)}" not found.`); continue; }
    if (doc.pages!.length === 1) { problems.push('A diagram must keep at least one page.'); continue; }
    const gone = pageDocument(doc, page.id);
    if (gone.nodes.some(n => isLocked(doc, n))) { problems.push(`Page "${page.name}" has locked shapes; unlock them first.`); continue; }
    const ids = new Set([...gone.nodes.map(n => n.id), ...gone.edges.map(e => e.id)]);
    doc.nodes = doc.nodes.filter(n => !ids.has(n.id));
    doc.edges = doc.edges.filter(e => !ids.has(e.id));
    if (doc.footnotes !== undefined) doc.footnotes = doc.footnotes.filter(f => !ids.has(f.targetId));
    const firstBefore = doc.pages![0]!.id;
    doc.pages = doc.pages!.filter(p => p.id !== page.id);
    // Shapes without a pageId lived on the old first page.
    if (firstBefore === page.id) doc.nodes = doc.nodes.map(n => n.pageId === undefined ? { ...n, pageId: doc.pages![0]!.id } : n);
    doc.nodes = doc.nodes.map(n => { if (n.linkPageId !== page.id) return n; const { linkPageId: _gone, ...rest } = n; return rest; });
  }
  const addLayers = (Array.isArray(args['addLayers']) ? args['addLayers'] as unknown[] : []).flatMap(l => str(record(l)['name']) ?? []);
  if (addLayers.length > 0) {
    doc = ensureLayers(doc);
    doc.layers = [...doc.layers!, ...addLayers.map(name => ({ id: randomUUID(), name: name.slice(0, MAX_PAGE_NAME_CHARS), visible: true, locked: false }))];
  }
  for (const u of Array.isArray(args['updateLayers']) ? args['updateLayers'] as unknown[] : []) {
    const ref = str(record(u)['layer']);
    const layer = ref === undefined ? undefined : findLayer(doc, ref);
    if (layer === undefined) { problems.push(`Layer "${ref ?? ''}" not found.`); continue; }
    const name = str(record(u)['name']);
    if (name !== undefined) layer.name = name.slice(0, MAX_PAGE_NAME_CHARS);
    if (typeof record(u)['visible'] === 'boolean') layer.visible = record(u)['visible'] as boolean;
    if (typeof record(u)['locked'] === 'boolean') layer.locked = record(u)['locked'] as boolean;
  }
  const pageRef = str(args['page']);
  const targetPage = pageRef === undefined ? firstPageId(doc) : findPage(doc, pageRef)?.id;
  if (targetPage === undefined) problems.push(`Page "${pageRef ?? ''}" not found.`);
  const lockedProblem = (node: DiagramNode): string => `"${node.label}" is locked; unlock it first (locked: false${node.locked === true ? '' : ', or unlock its layer'}).`;

  for (const ref of Array.isArray(args['removeNodes']) ? args['removeNodes'] as unknown[] : []) {
    if (typeof ref !== 'string') continue;
    const node = findNode(doc, ref);
    if (typeof node === 'string') { problems.push(node); continue; }
    if (isLocked(doc, node)) { problems.push(lockedProblem(node)); continue; }
    const gone = new Set([node.id, ...doc.edges.filter((e) => e.sourceId === node.id || e.targetId === node.id).map((e) => e.id)]);
    doc = {
      ...doc,
      nodes: doc.nodes.filter((n) => n.id !== node.id).map((n) => (n.parentId === node.id ? { ...n, parentId: null } : n)),
      edges: doc.edges.filter((e) => !gone.has(e.id)),
      ...(doc.footnotes !== undefined ? { footnotes: doc.footnotes.filter((f) => !gone.has(f.targetId)) } : {}),
    };
  }
  for (const u of Array.isArray(args['updateNodes']) ? args['updateNodes'] as Array<Record<string, unknown>> : []) {
    const ref = str(u['node']);
    const node = ref === undefined ? 'Each update needs a node.' : findNode(doc, ref);
    if (typeof node === 'string') { problems.push(node); continue; }
    if (u['locked'] === false) delete node.locked;
    if (isLocked(doc, node)) { problems.push(lockedProblem(node)); continue; }
    if (u['locked'] === true) node.locked = true;
    const linkRef = str(u['linkPage']);
    if (linkRef !== undefined) {
      const target = linkRef.toLowerCase() === 'none' ? null : findPage(doc, linkRef);
      if (target === undefined) problems.push(`Page "${linkRef}" not found.`);
      else if (target === null) delete node.linkPageId;
      else node.linkPageId = target.id;
    }
    const layerRef = str(u['layer']);
    if (layerRef !== undefined) {
      doc = ensureLayers(doc);
      const layer = findLayer(doc, layerRef);
      if (layer === undefined) problems.push(`Layer "${layerRef}" not found.`);
      else if (layer.id === doc.layers![0]!.id) delete node.layerId;
      else node.layerId = layer.id;
    }
    const movePageRef = str(u['page']);
    if (movePageRef !== undefined) {
      const page = findPage(doc, movePageRef);
      if (page === undefined) problems.push(`Page "${movePageRef}" not found.`);
      else if (page.id !== pageIdOf(doc, node)) {
        const moving = withNested(doc, node.id);
        node.parentId = null;
        doc.nodes.forEach(n => { if (moving.has(n.id)) n.pageId = page.id; });
        const crossing = new Set(doc.edges.filter(e => moving.has(e.sourceId) !== moving.has(e.targetId)).map(e => e.id));
        doc.edges = doc.edges.filter(e => !crossing.has(e.id));
        if (doc.footnotes !== undefined) doc.footnotes = doc.footnotes.filter(f => !crossing.has(f.targetId));
      }
    }
    const label = str(u['label']);
    const description = str(u['description']);
    const colour = oneOf(u['colour'], COLOUR_NAMES);
    if (label !== undefined) node.label = label;
    if (description !== undefined) node.description = description;
    if (colour !== undefined) { node.fill = DIAGRAM_COLOURS[colour]!.fill; node.stroke = DIAGRAM_COLOURS[colour]!.stroke; }
    if (u['footnote'] === true && !(doc.footnotes ?? []).some((f) => f.targetId === node.id)) {
      doc.footnotes = [...(doc.footnotes ?? []), { id: randomUUID(), targetId: node.id, source: 'description' }];
    }
    const size = (v: unknown): number | undefined => typeof v === 'number' && Number.isFinite(v) ? Math.max(MIN_EDITED_SIZE, Math.round(v)) : undefined;
    const width = size(u['width']);
    const height = size(u['height']);
    if (width !== undefined) node.width = width;
    if (height !== undefined) node.height = height;
    const at = (v: unknown, current: number): number => typeof v === 'number' && Number.isFinite(v) ? Math.round(v) - current : 0;
    shiftShapes(doc, withNested(doc, node.id), at(u['x'], node.x), at(u['y'], node.y));
    const borderStyle = oneOf(u['borderStyle'], STROKE_STYLES);
    if (borderStyle !== undefined) node.strokeStyle = borderStyle;
    const textSize = u['textSize'];
    if (typeof textSize === 'number' && Number.isInteger(textSize) && textSize >= DIAGRAM_LIMITS.minFontSize && textSize <= DIAGRAM_LIMITS.maxFontSize) node.fontSize = textSize;
    const parentRef = str(u['parent']);
    if (parentRef !== undefined) {
      if (parentRef.toLowerCase() === 'none') node.parentId = null;
      else {
        const parent = findNode(doc, parentRef);
        if (typeof parent === 'string') problems.push(parent);
        else if (!CONTAINER_KINDS.includes(parent.kind)) problems.push(`"${parent.label}" is not a group or swimlane.`);
        else if (withNested(doc, node.id).has(parent.id)) problems.push(`"${node.label}" cannot go inside itself or its own contents.`);
        else node.parentId = parent.id;
      }
    }
    if (node.kind === 'swimlane') {
      const owner = flowText(u['owner']);
      const order = typeof u['order'] === 'number' && Number.isFinite(u['order']) && Math.abs(u['order']) <= DIAGRAM_LIMITS.maxLaneOrder ? u['order'] : undefined;
      if (owner !== undefined || order !== undefined || (doc.diagramType === 'ai-flow' && node.lane === undefined)) {
        node.lane = { ...node.lane, order: order ?? node.lane?.order ?? nextLaneOrder(doc), ...(owner !== undefined ? { owner } : {}) };
        relayout = true;
      }
      continue;
    }
    if ((NODE_KINDS as readonly string[]).includes(node.kind)) {
      const flow = flowStepFrom(u, node.flow);
      if (flow !== undefined) node.flow = flow;
      else if (u['stepType'] !== undefined || u['agent'] !== undefined || u['controls'] !== undefined) problems.push(`"${node.label}" needs a stepType before AI flow details can be set.`);
    }
    const laneRef = str(u['lane']);
    if (laneRef !== undefined) {
      const lane = findLane(doc, laneRef, new Map());
      if (lane === undefined) problems.push(`Lane "${laneRef}" not found.`);
      else { node.parentId = lane.id; relayout = true; }
    }
  }
  for (const u of Array.isArray(args['updateEdges']) ? args['updateEdges'] as Array<Record<string, unknown>> : []) {
    const edge = findEdge(doc, u);
    if (typeof edge === 'string') { problems.push(edge); continue; }
    const label = str(u['label']);
    if (label !== undefined) edge.label = label;
    const flow = flowEdgeFrom(u, doc.diagramType === 'ai-flow', edge.flow);
    if (flow !== undefined) {
      const typeChanged = flow.edgeType !== edge.flow?.edgeType;
      edge.flow = flow;
      if (typeChanged) { edge.stroke = EDGE_STYLES[flow.edgeType].stroke; edge.dashed = EDGE_STYLES[flow.edgeType].dashed; }
    }
    if (typeof u['dashed'] === 'boolean') edge.dashed = u['dashed'];
    const arrows = oneOf(u['arrows'], EDGE_ARROWS);
    if (arrows !== undefined) edge.arrows = arrows;
    const route = oneOf(u['route'], EDGE_ROUTES);
    if (route !== undefined && route !== edge.route) { edge.route = route; edge.waypoints = []; }
  }
  for (const u of Array.isArray(args['removeEdges']) ? args['removeEdges'] as Array<Record<string, unknown>> : []) {
    const edge = findEdge(doc, record(u));
    if (typeof edge === 'string') { problems.push(edge); continue; }
    doc.edges = doc.edges.filter(e => e.id !== edge.id);
    if (doc.footnotes !== undefined) doc.footnotes = doc.footnotes.filter(f => f.targetId !== edge.id);
  }
  for (const a of Array.isArray(args['align']) ? args['align'] as unknown[] : []) {
    const mode = oneOf(record(a)['mode'], ALIGN_MODES);
    const shapes = outermostShapes(doc, record(a)['nodes'], problems);
    if (mode === undefined || shapes.length < 2) { problems.push('Align needs a mode and at least two separate shapes.'); continue; }
    const locked = shapes.find(s => isLocked(doc, s));
    if (locked !== undefined) { problems.push(lockedProblem(locked)); continue; }
    alignShapes(doc, shapes, mode);
  }
  for (const d of Array.isArray(args['distribute']) ? args['distribute'] as unknown[] : []) {
    const axis = oneOf(record(d)['axis'], ['horizontal', 'vertical'] as const);
    const shapes = outermostShapes(doc, record(d)['nodes'], problems);
    if (axis === undefined || shapes.length < 3) { problems.push('Distribute needs an axis and at least three separate shapes.'); continue; }
    const locked = shapes.find(s => isLocked(doc, s));
    if (locked !== undefined) { problems.push(lockedProblem(locked)); continue; }
    distributeShapes(doc, shapes, axis);
  }
  const lanes = laneSpecs(args['addLanes']);
  const nodes = nodeSpecs(args['addNodes']);
  const edges = edgeSpecs(args['addEdges'], doc.diagramType === 'ai-flow' || lanes.length > 0);
  const page = targetPage ?? null;
  if (lanes.length > 0 || (doc.diagramType === 'ai-flow' && (nodes.length > 0 || edges.length > 0))) {
    doc = withPage(doc, page, pageDoc => {
      const added = addToAiFlow(pageDoc, lanes, nodes, edges);
      problems.push(...added.problems);
      return added.doc;
    });
    relayout = false;
  } else if (nodes.length > 0 || edges.length > 0) {
    doc = withPage(doc, page, pageDoc => {
      const added = addToDiagram(pageDoc, nodes, edges);
      problems.push(...added.problems);
      return added.doc;
    });
  }
  for (const raw of Array.isArray(args['insertItems']) ? (args['insertItems'] as unknown[]).slice(0, MAX_INSERT_ITEMS) : []) {
    const entry = record(raw);
    const fragment = entry[RESOLVED_DOCUMENT] as DiagramDocument | undefined;
    if (fragment === undefined) { problems.push(`Library item "${str(entry['item']) ?? ''}" was not found.`); continue; }
    doc = withPage(doc, page, pageDoc => placeFragment(pageDoc, fragment, num(entry['x']), num(entry['y'])));
  }
  if (relayout) {
    const locked = pageDocument(doc, page).nodes.find(n => isLocked(doc, n));
    if (args['relayout'] === true && locked !== undefined) problems.push(`Relayout would move locked shapes. ${lockedProblem(locked)}`);
    else if (doc.diagramType === 'ai-flow') doc = withPage(doc, page, layoutAiFlow);
    else if (args['relayout'] === true) doc = withPage(doc, page, pageDoc => tidyOrColumns(pageDoc));
  }
  const legend = legendFrom(args['legend'], doc.legend);
  if (legend !== undefined) doc.legend = legend;
  return { doc, problems };
}

/** Loads a diagram and applies update_diagram's changes without saving them. */
export async function planDiagramUpdate(args: Record<string, unknown>): Promise<
  { error: string; problems?: string[] } | { id: string; revision: number; before: DiagramDocument; doc: DiagramDocument }
> {
  const id = str(args['diagramId']);
  if (id === undefined) return { error: 'diagramId is required.' };
  const { getDiagram, getCanvasType } = await import('../services/diagramService.js');
  if (await getCanvasType(id) !== 'diagram') return { error: 'Diagram not found.' };
  const current = await getDiagram(id);
  const resolved = await resolveLibraryRefs(id, args);
  const { doc, problems } = applyDiagramUpdate(current.document, resolved.args);
  problems.unshift(...resolved.problems);
  if (problems.length) return { error: 'No diagram changes were saved. Resolve these shape/connector references and retry the complete edit.', problems };
  if (doc.nodes.length > MAX_DIAGRAM_NODES * 4) return { error: 'That would make the diagram too large.' };
  return { id, revision: current.revision, before: current.document, doc };
}

async function updateDiagram(args: Record<string, unknown>): Promise<unknown> {
  const plan = await planDiagramUpdate(args);
  if ('error' in plan) return plan;
  const { id, revision, doc } = plan;
  const { saveDiagram } = await import('../services/diagramService.js');
  const { updateCanvas } = await import('../services/canvasService.js');
  const saved = await saveDiagram(id, { revision, document: doc });
  const title = str(args['title']);
  if (title !== undefined) await updateCanvas(id, { title });
  return {
    success: true, diagram: { id, shapes: saved.document.nodes.length, connectors: saved.document.edges.length, revision: saved.revision },
    url: `${env.FRONTEND_BASE_URL}/think?mapId=${id}`,
    note: 'Saved to the database. The open editor reconciles the saved revision after the turn; pending local edits remain protected by conflict handling. This result does not verify editor visibility or visual quality.',
    ...(saved.document.diagramType === 'ai-flow' ? { governance: governanceSummary(saved.document) } : {}),
  };
}

async function importDiagramFromLibrary(db: Pool, args: Record<string, unknown>): Promise<unknown> {
  const documentId = str(args['documentId']);
  if (documentId === undefined) return { error: 'documentId is required.' };
  const { rows } = await db.query<{ blob_path: string | null; filename: string | null }>(
    `SELECT metadata->>'blobPath' AS blob_path, metadata->>'filename' AS filename FROM content_items WHERE id::text = $1`, [documentId]);
  const row = rows[0];
  if (row === undefined) return { error: 'That Library document was not found.' };
  if (row.blob_path === null || row.filename === null || !/\.(drawio|dio|xml|vsdx|vsdm)$/i.test(row.filename)) {
    return { error: 'That document is not a draw.io or Visio file with a stored original.' };
  }
  const projectRef = str(args['projectId']);
  const project = projectRef !== undefined ? await resolveProjectId(db, projectRef) : null;
  if (projectRef !== undefined && project === null) return { error: `Workstream "${projectRef}" was not found.` };
  const { downloadDocument } = await import('./chatFiles.js');
  const { importDiagramFile } = await import('../services/diagramImportService.js');
  const diagrams = await importDiagramFile(await downloadDocument(db, row.blob_path), row.filename, project);
  return {
    success: true,
    diagrams: diagrams.map(d => ({ ...d, url: `${env.FRONTEND_BASE_URL}/think?mapId=${d.id}` })),
    note: 'A new diagram was created (each file page is a page of it); the original file is unchanged. Report the approximations listed in notes.',
  };
}

async function setDiagramProjects(db: Pool, args: Record<string, unknown>): Promise<unknown> {
  const id = str(args['diagramId']);
  if (id === undefined) return { error: 'diagramId is required.' };
  const { getCanvasType } = await import('../services/diagramService.js');
  if (await getCanvasType(id) !== 'diagram') return { error: 'Diagram not found.' };
  const patch: { project?: string | null; usedInProjectIds?: string[]; tagIds?: string[] } = {};
  if (typeof args['projectId'] === 'string') {
    const ref = args['projectId'].trim();
    patch.project = ref === '' ? null : await resolveProjectId(db, ref);
    if (ref !== '' && patch.project === null) return { error: `Workstream "${ref}" was not found.` };
  }
  if (Array.isArray(args['usedInProjectIds'])) {
    const ids: string[] = [];
    for (const ref of args['usedInProjectIds'] as unknown[]) {
      if (typeof ref !== 'string' || ref.trim() === '') continue;
      const projectId = await resolveProjectId(db, ref.trim());
      if (projectId === null) return { error: `Workstream "${ref}" was not found.` };
      ids.push(projectId);
    }
    patch.usedInProjectIds = ids;
  }
  if (Array.isArray(args['tags'])) {
    const ids: string[] = [];
    for (const ref of args['tags'] as unknown[]) {
      if (typeof ref !== 'string' || ref.trim() === '') continue;
      const name = ref.trim();
      const slug = name.toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');
      const found = await db.query<{ id: string }>(
        `SELECT id::text FROM tags WHERE id::text = lower($1) OR slug = $2 OR lower(name) = lower($1) ORDER BY (id::text = lower($1)) DESC, (slug = $2) DESC, id LIMIT 1`,
        [name, slug]);
      if (found.rows[0] === undefined) return { error: `Tag "${name}" was not found. Use an existing taxonomy tag.` };
      ids.push(found.rows[0].id);
    }
    patch.tagIds = ids;
  }
  if (Object.keys(patch).length === 0) return { error: 'Nothing to change.' };
  const { updateCanvas } = await import('../services/canvasService.js');
  const saved = await updateCanvas(id, patch);
  if (saved === null) return { error: 'Diagram not found.' };
  const tagNames = saved.tagIds.length === 0 ? [] : (await db.query<{ name: string }>(
    'SELECT name FROM tags WHERE id = ANY($1::uuid[]) ORDER BY name', [saved.tagIds])).rows.map(r => r.name);
  return { success: true, diagram: { id, project: saved.project, usedInProjectIds: saved.usedInProjectIds, tags: tagNames },
    url: `${env.FRONTEND_BASE_URL}/think?mapId=${id}` };
}

// ── Mind maps ────────────────────────────────────────────────────────────────

async function createMindMap(db: Pool, args: Record<string, unknown>): Promise<unknown> {
  const title = str(args['title']);
  const ideas = (Array.isArray(args['ideas']) ? args['ideas'] as Array<Record<string, unknown>> : [])
    .flatMap((i) => { const label = str(i['label']); return label === undefined ? [] : [{ label, body: str(i['body']), parent: str(i['parent']) }]; });
  if (title === undefined || ideas.length === 0) return { error: 'A title and at least one idea are needed.' };
  if (ideas.length > MAX_MAP_IDEAS) return { error: `At most ${MAX_MAP_IDEAS.toString()} ideas per map.` };
  const projectRef = str(args['projectId']);
  const project = projectRef === undefined ? null : await resolveProjectId(db, projectRef);
  const { createCanvas, applyOps } = await import('../services/canvasService.js');
  const canvas = await createCanvas({ title, rootLabel: str(args['centre']) ?? title, ...(project !== null ? { project } : {}) });
  const rootId = canvas.nodes[0]?.id;
  if (rootId === undefined) return { error: 'Could not create the map.' };
  const ids = new Map<string, string>();
  const ops = ideas.map((idea) => {
    const id = randomUUID();
    const parent = idea.parent !== undefined ? ids.get(idea.parent.toLowerCase()) ?? rootId : rootId;
    ids.set(idea.label.toLowerCase(), id);
    return {
      op: 'add' as const, id, label: idea.label, ...(idea.body !== undefined ? { body: idea.body } : {}),
      connectTo: { nodeId: parent, edgeId: randomUUID() },
    };
  });
  await applyOps(canvas.id, ops);
  return { success: true, map: { id: canvas.id, title, ideas: ideas.length }, url: `${env.FRONTEND_BASE_URL}/think?mapId=${canvas.id}` };
}
