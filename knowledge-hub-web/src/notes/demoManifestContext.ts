import { createContext, useContext } from 'react';
import type { DemoManifest } from '../../../knowledge-hub-backend/src/utils/scriptDemoPackage';

/** The read-only application manifest imported with the open Script, or null for Turnaround and plain scripts. */
export const DemoManifestContext = createContext<DemoManifest | null>(null);

export function useDemoManifest(): DemoManifest | null {
  return useContext(DemoManifestContext);
}
