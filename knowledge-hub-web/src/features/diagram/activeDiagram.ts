/**
 * features/diagram/activeDiagram.ts — the diagram open in Think, so changes
 * Athena proposes are applied through its editor (instant, undoable) rather
 * than saved behind its back.
 */

interface ActiveDiagram {
  diagramId: string;
  apply: (changes: Array<Record<string, unknown>>, expectedRevision: number) => Promise<void>;
}

let active: ActiveDiagram | null = null;

export function setActiveDiagram(diagram: ActiveDiagram | null): void {
  active = diagram;
}

/** Clears the registration only if it still belongs to this diagram. */
export function clearActiveDiagram(diagramId: string): void {
  if (active?.diagramId === diagramId) active = null;
}

export function getActiveDiagram(diagramId: string): ActiveDiagram | null {
  return active !== null && active.diagramId === diagramId ? active : null;
}
