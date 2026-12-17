import type { PresentationArtwork, PresentationBrand, PresentationVisualScene } from '../src/elgatoProtocol';
import type { VisualComposition, VisualLink, VisualNode, VisualVideoState } from './visualComposition';

export interface VisualPacket {
  scene: Pick<PresentationVisualScene, 'id' | 'template' | 'title' | 'subtitle' | 'imageUrl' | 'imageAlt'> & {
    items: Array<{ label: string; detail: string; at?: number; cue?: { blockId: string; quote: string } }>;
    artwork?: PresentationArtwork;
    layout?: PresentationVisualScene['layout'];
    composition?: VisualComposition;
    presenterLayout?: boolean;
    brandMark?: PresentationVisualScene['brandMark'];
    theme?: PresentationVisualScene['theme'];
    svg?: string;
    html?: string;
    section?: number;
  } | null;
  revealed: number;
  error: string | null;
  page: number;
  total: number;
  presentationTitle: string;
  animate?: boolean;
  video?: VisualVideoState;
  videoClientId?: string;
}
/** The owner's brand pack (see PresentationBrand); every part is optional. */
export type VisualBrand = PresentationBrand;
export interface VisualRenderer {
  (packet: VisualPacket): void;
  /** Applies (or, with null, clears) the brand artwork and redraws the current slide. */
  setBrand(brand: VisualBrand | null): void;
  disconnectVideo(message: string): void;
  dispose(): void;
}
export const VISUAL_BUILD_INTERVAL_MS: number;
/** The one theme every Freeform slide page shares, supplied to the page as CSS variables. */
export const FREEFORM_THEME: Readonly<Record<'ground' | 'surface' | 'text' | 'muted' | 'line' | 'accent' | 'glow' | 'display' | 'body', string>>;
/** A Freeform slide page as the complete sandboxed document: content policy, theme and fonts, then the page. */
export function freeformSlidePage(html: string, fontCss?: string): string;
export function visualBuildSteps(items: ReadonlyArray<{ at?: number; cue?: { blockId: string; quote: string } }>): number[];
/** Snaps comparable nodes to shared centre lines, equal sizes and even gaps without breaking separations or containment. */
export function alignVisualNodes(nodes: VisualNode[], links?: VisualLink[]): VisualNode[];
/** A node's position, scale, opacity and focus once every state up to this build step has applied. */
export function visualNodeState(node: Pick<VisualNode, 'x' | 'y' | 'states'>, revealed: number): { x: number; y: number; scale: number; opacity: number; focus: boolean };
export function createVisualRenderer(stage: HTMLElement, status: HTMLElement, footerHost: HTMLElement, options?: {
  captureVideo?: boolean;
  /** Where the host serves the two Freeform theme fonts (assets/fonts); omitted when they sit beside the page. */
  freeformFonts?: { display: string; body: string };
  onVideoState?: (state: VisualVideoState) => void;
}): VisualRenderer;
