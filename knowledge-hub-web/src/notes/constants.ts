/**
 * notes/constants.ts — string constants and option lists for the Notes feature.
 */

export const AUTOSAVE_INTERVAL_MS = 5 * 60_000; // 5 minutes
export const SAVED_BANNER_DURATION_MS = 2_000;

export const UNTITLED_DOCUMENT = 'Untitled';

// ── Content type options ──────────────────────────────────────────────────────

export type ContentType =
  | 'deliverable-brief'
  | 'email-draft'
  | 'deal-desk'
  | 'design'
  | 'blog'
  | 'podcast'
  | 'podcast-episode'
  | 'podcast-show-notes'
  | 'newsletter'
  | 'project'
  | 'note'
  | 'script'
  | 'architecture'
  | 'meeting'
  | 'research'
  | 'spec'
  | 'use-case'
  | 'definition'
  | 'daily-reflection';

export type ContentTypeGroup = 'Work' | 'Publishing' | 'Thinking';

export interface ContentTypeOption {
  id: ContentType;
  label: string;
  group: ContentTypeGroup;
  /** Kept only so existing notes still show their type; not offered when choosing a type. */
  legacy?: boolean;
  /** Set only by the feature that creates the note; shown and filterable, but not offered when choosing a type. */
  systemAssigned?: boolean;
}

/** Whether the content-type picker should list an option for a note currently of type `current`. */
export function offeredInTypePicker(option: ContentTypeOption, current: ContentType): boolean {
  return (!option.legacy && !option.systemAssigned) || option.id === current;
}

/** Stored ids never change — other features key off them. Only labels and grouping are presentational. */
export const CONTENT_TYPE_OPTIONS: ContentTypeOption[] = [
  { id: 'deliverable-brief', label: 'Deliverable brief', group: 'Work' },
  { id: 'email-draft', label: 'Email draft', group: 'Work' },
  { id: 'deal-desk', label: 'Deal desk', group: 'Work' },
  { id: 'design',               label: 'Design',             group: 'Work' },
  { id: 'meeting',              label: 'Meeting notes',      group: 'Work' },
  { id: 'project',              label: 'Workstream note',       group: 'Work' },
  { id: 'use-case',             label: 'Use case',           group: 'Work' },
  { id: 'spec',                 label: 'Technical spec',     group: 'Work', legacy: true },
  { id: 'architecture',         label: 'Architecture doc',   group: 'Work' },
  { id: 'blog',                 label: 'Blog draft',         group: 'Publishing' },
  { id: 'newsletter',           label: 'Newsletter edition', group: 'Publishing' },
  { id: 'podcast-episode',      label: 'Podcast',            group: 'Publishing' },
  { id: 'podcast',              label: 'Podcast script',     group: 'Publishing' },
  { id: 'podcast-show-notes',   label: 'Podcast show notes', group: 'Publishing' },
  { id: 'script',               label: 'Script',             group: 'Publishing' },
  { id: 'note',                 label: 'General note',       group: 'Thinking' },
  { id: 'research',             label: 'Research brief',     group: 'Thinking' },
  { id: 'definition',           label: 'Definition',         group: 'Thinking' },
  { id: 'daily-reflection',     label: 'Daily reflection',   group: 'Thinking', systemAssigned: true },
];

export const CONTENT_TYPE_GROUPS: { label: ContentTypeGroup; options: ContentTypeOption[] }[] =
  (['Work', 'Publishing', 'Thinking'] as const).map((label) => ({
    label,
    options: CONTENT_TYPE_OPTIONS.filter((option) => option.group === label),
  }));

// ── Tag type per content type ─────────────────────────────────────────────────

export const CONTENT_TYPE_TAG: Record<ContentType, 'green' | 'teal' | 'purple' | 'blue' | 'gray' | 'red' | 'cyan' | 'magenta' | 'orange'> = {
  'deliverable-brief': 'teal',
  'email-draft': 'blue',
  'deal-desk': 'magenta',
  design:              'teal',
  blog:                'green',
  podcast:             'teal',
  'podcast-episode':   'cyan',
  'podcast-show-notes': 'purple',
  newsletter:          'purple',
  project:             'blue',
  note:                'gray',
  script:              'red',
  architecture:        'blue',
  meeting:             'orange',
  research:            'cyan',
  spec:                'magenta',
  'use-case':          'teal',
  definition:          'gray',
  'daily-reflection':  'purple',
};

// ── Use case template ─────────────────────────────────────────────────────────

/**
 * Skeleton inserted when an empty note is switched to the "Use case" content
 * type. Use cases are captured as free-form prose under a fixed set of
 * headings rather than structured fields, so the whole note stays searchable
 * and Athena can compare across the library without a bespoke schema. The
 * headings exist to make the comparison possible — they're the questions a
 * client actually asks (commercial shape, document dependencies, deployment)
 * as much as the narrative itself.
 */
export const USE_CASE_TEMPLATE_HEADINGS: string[] = [
  'Summary',
  'Client & vertical context',
  'Personas',
  'Trigger & problem',
  'Narrative walkthrough',
  'Agents & orchestration',
  'Guardrails and human-in-the-loop',
  'Data & document dependencies (native vs converted)',
  'Value & measurement (forecast vs booked)',
  'Deployment considerations',
  'Commercial shape',
  'Open questions & risks',
  'Related assets',
];

export const DELIVERABLE_BRIEF_HEADINGS = [
  'Outcome & definition of done', 'Sources & evidence', 'Decisions only you can make',
  'Deliverable specification (format, audience, structure, template)', 'Target OneDrive path',
];

// ── Deal desk ─────────────────────────────────────────────────────────────────

/** Must match the backend (goals/dealDeskNote.ts): the weekly job finds these tables by heading. */
export const DEAL_STAGES = ['Qualify', 'Shape', 'Propose', 'Negotiate', 'Won', 'Lost'] as const;
export type DealStage = typeof DEAL_STAGES[number];

const DEAL_NEXT_STEP_COLUMNS = ['Action', 'Owner', 'Due', 'Done'];
const DEAL_PEOPLE_COLUMNS = ['Name', 'Role', 'Stance'];
const DEAL_BULLET_HEADINGS = ['Objections heard', 'Proof points', 'Competitor moves'];

const dealTable = (columns: string[]) => ({
  type: 'table' as const,
  content: {
    type: 'tableContent' as const,
    headerRows: 1,
    rows: [{ cells: columns }, { cells: columns.map(() => '') }],
  },
});

/** Skeleton for an empty note switched to "Deal desk": title, intro, two tables, then bulleted sections. */
export function dealDeskTemplate(title: string) {
  return [
    { type: 'heading' as const, props: { level: 1 as const }, content: title },
    { type: 'paragraph' as const, content: '' },
    { type: 'heading' as const, props: { level: 2 as const }, content: 'Next step' },
    dealTable(DEAL_NEXT_STEP_COLUMNS),
    { type: 'heading' as const, props: { level: 2 as const }, content: 'Who matters' },
    dealTable(DEAL_PEOPLE_COLUMNS),
    ...DEAL_BULLET_HEADINGS.flatMap(heading => [
      { type: 'heading' as const, props: { level: 2 as const }, content: heading },
      { type: 'bulletListItem' as const, content: '' },
    ]),
  ];
}

// ── BlockNote g100 theme override ─────────────────────────────────────────────

export const BLOCKNOTE_G100_THEME = {
  colors: {
    editor:   { text: '#f4f4f4', background: '#161616' },  // $text-primary / $background
    menu:     { text: '#f4f4f4', background: '#262626' },  // $layer-01
    tooltip:  { text: '#c6c6c6', background: '#393939' },  // $text-secondary / $layer-02
    hovered:  { text: '#f4f4f4', background: '#353535' },  // $layer-hover-01
    selected: { text: '#f4f4f4', background: '#0f62fe' },  // $interactive
    disabled: { text: '#6f6f6f', background: '#262626' },  // $text-disabled
    shadow:   'rgba(0,0,0,0.5)',
    border:   '#393939',                                    // $border-subtle-01
    sideMenu: '#6f6f6f',
  },
  borderRadius: 2,
  fontFamily: { default: "'IBM Plex Sans', 'Helvetica Neue', Arial, sans-serif" },
} as const;

// ── GitHub modal strings ──────────────────────────────────────────────────────

export const GITHUB_MODAL_HEADING = 'Push to GitHub';
export const GITHUB_MODAL_LABEL = 'Confirm push';
export const GITHUB_COMMIT_PLACEHOLDER = 'Add note: <title>';
