export type VisualTone = 'teal' | 'blue' | 'purple' | 'neutral' | 'warning' | 'success';
export type VisualIcon = '' | 'person' | 'worker' | 'document' | 'check' | 'system' | 'arrow' | 'boundary' | 'clock' | 'quality' | 'coin' | 'gauge';
/** Trusted vector illustrations drawn by the renderer; the model chooses an id, never markup. */
export type VisualAsset = 'foundation' | 'workforce-pair' | 'copilot' | 'agent' | 'automation' | 'system' | 'owner'
  | 'outcome' | 'boundary' | 'layers' | 'process' | 'plan';
/** Visual weight of a panel, icon or asset: hero is the one focal subject, secondary supports it. */
export type VisualRole = 'hero' | 'primary' | 'secondary';
export type VisualPort = 'top' | 'right' | 'bottom' | 'left';
export type VisualVideoMode = 'guide' | 'camera' | 'off';
export interface VisualVideoState {
  mode: VisualVideoMode;
  status: 'idle' | 'waiting' | 'requesting' | 'active' | 'error';
  error: string | null;
  requestId: string;
}
/**
 * A change to a node once `at` items have been revealed. States accumulate in order and are recomputed from the
 * reveal count, so seeking backwards restores earlier states. x/y are the node's new top-left corner and scale
 * grows or shrinks it about its centre.
 */
export interface VisualNodeState {
  at: number;
  x?: number; y?: number;
  scale?: number;
  opacity?: number;
  /** Draws a tone ring around a panel, icon or asset. */
  focus?: boolean;
}
export interface VisualNode {
  id: string;
  kind: 'panel' | 'text' | 'icon' | 'image' | 'asset' | 'stat' | 'block' | 'quote';
  /** Required for, and only valid on, asset nodes. */
  asset?: VisualAsset;
  role?: VisualRole;
  states?: VisualNodeState[];
  x: number; y: number; width: number; height: number;
  label: string; detail: string;
  tone: VisualTone;
  icon: VisualIcon;
  reveal: number;
  entrance?: 'fade' | 'rise' | 'left' | 'right' | 'scale' | 'wipe';
  emphasis?: 'highlight' | 'underline' | 'strike';
  /** Text-node type scale; defaults to 'm'. */
  size?: 'xl' | 'l' | 'm' | 's';
  /** Short mono uppercase label shown above the node label. */
  kicker?: string;
}
export interface VisualLink {
  from: string; to: string; label: string;
  tone: VisualTone;
  reveal: number;
  style: 'solid' | 'dashed' | 'line';
  motion?: 'draw' | 'flow';
  route?: 'direct' | 'arc';
  fromPort?: VisualPort;
  toPort?: VisualPort;
}
export interface VisualPatternSubject {
  id: string; label: string; detail: string; tone: VisualTone; reveal: number;
  /** A drawn graphic for this subject; otherwise the pattern's kind is used. */
  asset?: VisualAsset;
  icon?: VisualIcon;
  kicker?: string;
  emphasis?: 'highlight' | 'underline' | 'strike';
}
/** A designer-chosen structure; the layout engine derives every node box from it. */
export interface VisualPattern {
  type: 'flow' | 'converge' | 'branch' | 'stack' | 'compare' | 'hub' | 'cycle' | 'statement' | 'tree' | 'tiers';
  kind: 'icon' | 'panel' | 'text' | 'block';
  focus?: string;
  subjects: VisualPatternSubject[];
}
/** Structured slide content for the Imagine theme; see utils/visualDeck.ts for the parser and guidance. */
export interface VisualDeckNote { lead: string; text: string; reveal: number; place?: 'top' | 'bottom' }
/** Optional role colour and symbol on a deck element; the colour meanings are the same as for diagram subjects. */
export interface VisualDeckAccent { tone?: VisualTone; icon?: VisualIcon }
export interface VisualDeckCard extends VisualDeckAccent { kicker: string; title: string; detail: string; meta: string; reveal: number }
/** One axis of a 2x2 matrix: what it measures and the names of its low and high ends. */
export interface VisualDeckAxis { label: string; low: string; high: string }
export interface VisualDeckSide extends VisualDeckAccent { kicker: string; title: string; points: string[]; reveal: number }
export interface VisualDeckLane { label: string; cells: string[][] }
/** One stage of a sales or delivery motion: its name above a card of actions, with an optional labelled footer such as the key move. */
export interface VisualDeckStage extends VisualDeckAccent { title: string; heading: string; bullets: string[]; footer?: { label: string; text: string }; reveal: number }
/** A library picture of the Imagine theme (supplied by the brand pack); see DECK_IMAGES in utils/visualDeck.ts. */
export type VisualDeckImage = 'workshop' | 'operations' | 'pairing' | 'conversation' | 'data-centre' | 'ev-charging' | 'connections' | 'blocks' | 'lattice' | 'platform';
/** Retired: older saved slides may carry it; it is dropped on parse and ignored by the renderer. */
export type VisualDeckSurface = 'dark' | 'blue';
export interface VisualDeckFrame { intro?: string; callout?: VisualDeckNote; footnote?: VisualDeckNote; surface?: VisualDeckSurface }
export type VisualDeck = VisualDeckFrame & (
  | { layout: 'table'; columns: string[]; columnWidths?: number[]; focusColumn?: number; rows: Array<{ cells: string[]; reveal: number }> }
  | { layout: 'stages'; stages: VisualDeckStage[] }
  | { layout: 'cards'; direction: 'rows' | 'columns'; groups: Array<{ label: string; cards: VisualDeckCard[] }> }
  | { layout: 'kpis'; cards: Array<VisualDeckAccent & { value: string; label: string; detail: string; reveal: number }> }
  | { layout: 'tiers'; cards: VisualDeckCard[] }
  | { layout: 'roadmap'; phases: Array<{ title: string; period: string; reveal: number }>; lanes: VisualDeckLane[] }
  | { layout: 'lanes'; steps: Array<{ kicker: string; title: string; reveal: number }>; lanes: VisualDeckLane[] }
  | { layout: 'agenda'; entries: Array<{ time: string; title: string; note: string; reveal: number }> }
  | { layout: 'steps'; heading: string; steps: Array<{ text: string; reveal: number }>; aside?: { title: string; bullets: string[]; reveal: number } }
  | { layout: 'columns'; panels: Array<VisualDeckAccent & { title: string; meta: string; bullets: string[]; reveal: number }> }
  | { layout: 'statement'; kicker: string; text: string; detail: string; marks: Array<{ phrase: string; reveal: number }> }
  | { layout: 'contrast'; sides: [VisualDeckSide, VisualDeckSide] }
  | { layout: 'photos'; images: Array<{ image: VisualDeckImage; reveal: number }> }
  | { layout: 'split'; image: VisualDeckImage; detail: string }
  | { layout: 'figures'; figures: Array<{ value: string; label: string; reveal: number }> }
  | { layout: 'icons'; items: Array<VisualDeckAccent & { title: string; detail: string; reveal: number }> }
  | { layout: 'stack'; layers: Array<VisualDeckAccent & { kicker: string; title: string; detail: string; reveal: number }> }
  | { layout: 'matrix'; xAxis: VisualDeckAxis; yAxis: VisualDeckAxis; quadrants: Array<VisualDeckAccent & { title: string; detail: string; reveal: number; focus?: boolean }> });
export interface VisualComposition {
  label: string;
  imagePrompt: string;
  imageTreatment?: 'full' | 'blend';
  /** Lays the composition out around the presenter video at full size instead of shrinking it. */
  frame?: 'around-presenter';
  /** When present, nodes are generated from it and must not be hand-edited. */
  pattern?: VisualPattern;
  /** An Imagine-theme deck layout. When present it is the whole scene: nodes and links stay empty. */
  deck?: VisualDeck;
  nodes: VisualNode[];
  links: VisualLink[];
}
