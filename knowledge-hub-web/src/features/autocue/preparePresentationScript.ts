import { inlineText, prepareEntityLinkExport } from '../../notes/linkLabels';
import { presentationScript } from './presentationScript';
import type { DemoManifest } from '../../../../knowledge-hub-backend/src/utils/scriptDemoPackage';

export async function preparePresentationScript(contentJson: string, options: { script?: boolean; demoManifest?: DemoManifest | null } = {}): Promise<ReturnType<typeof presentationScript>> {
  await prepareEntityLinkExport(JSON.parse(contentJson));
  return presentationScript(contentJson, { ...options, resolveMention: inlineText });
}
