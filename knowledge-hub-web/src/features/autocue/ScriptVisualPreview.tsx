import { useEffect, useRef, useState } from 'react';
import { parseScriptVisuals, visualSourceCurrent, type VisualScriptBlock } from '../../../../knowledge-hub-backend/src/utils/scriptVisuals';
import css from '../../../../athena-desktop/assets/visuals.css?raw';
import { createVisualRenderer, visualBuildSteps, VISUAL_BUILD_INTERVAL_MS, type VisualRenderer } from '../../../../athena-desktop/assets/visuals.js';
import displayFont from '../../../../athena-desktop/assets/fonts/bricolage-grotesque-latin-opsz-normal.woff2?url';
import bodyFont from '../../../../athena-desktop/assets/fonts/dm-sans-latin-opsz-normal.woff2?url';
import { useScriptVideoState } from './scriptVideoState';
import { useVisualBrand } from './visualBrand';
import { visualDeckText } from '../../../../knowledge-hub-backend/src/utils/visualDeck';
import './scriptVisuals.scss';

export function ScriptVisualPreview({ section, ask, proposed = false, presentationTitle = '', pageOffset = 0, totalScenes }: {
  section: VisualScriptBlock; ask?: (sceneId?: string) => void; proposed?: boolean;
  presentationTitle?: string; pageOffset?: number; totalScenes?: number;
}): React.JSX.Element {
  const frame = useRef<HTMLDivElement>(null);
  const renderer = useRef<VisualRenderer | null>(null);
  const video = useScriptVideoState();
  const brand = useVisualBrand();
  const [step, setStep] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const raw = section.props?.scriptVisuals;
  const [previousRaw, setPreviousRaw] = useState(raw);
  if (previousRaw !== raw) {
    setPreviousRaw(raw);
    setStep(-1);
    setPlaying(false);
  }
  let plan: ReturnType<typeof parseScriptVisuals> | null = null;
  let error: string | null = null;
  try { if (raw) plan = parseScriptVisuals(raw); }
  catch (err) { error = err instanceof Error ? err.message : 'The visuals could not be read.'; }
  const stale = !proposed && !!plan && !visualSourceCurrent(plan.source, section);
  const frames = plan?.scenes.flatMap(scene => visualBuildSteps(scene.items).map(revealed => ({ scene, revealed }))) ?? [];
  const current = step < 0 && plan?.scenes[0]
    ? { scene: plan.scenes[0], revealed: plan.scenes[0].items.length } : frames[Math.max(0, step)] ?? null;
  useEffect(() => {
    const host = frame.current;
    if (!host) return;
    const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
    const styles = document.createElement('style');
    styles.textContent = css.replaceAll('100vh', '100cqh').replaceAll('position: fixed', 'position: absolute');
    const root = document.createElement('div');
    root.className = 'visual-root';
    const stage = document.createElement('main');
    stage.setAttribute('aria-label', 'Presentation visual');
    const status = document.createElement('p');
    status.id = 'status';
    status.setAttribute('role', 'status');
    status.hidden = true;
    root.append(stage, status);
    shadow.replaceChildren(styles, root);
    renderer.current = createVisualRenderer(stage, status, root, { freeformFonts: { display: displayFont, body: bodyFont } });
    return () => { renderer.current?.dispose(); renderer.current = null; shadow.replaceChildren(); };
  }, [!!plan]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { renderer.current?.setBrand(brand); }, [brand, !!plan]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const page = current && plan ? pageOffset + plan.scenes.findIndex(scene => scene.id === current.scene.id) + 1 : 0;
    renderer.current?.({
      scene: current?.scene ?? null, revealed: current?.revealed ?? 0, error: null,
      presentationTitle, page, total: totalScenes ?? plan?.scenes.length ?? 0,
      video, animate: step >= 0,
    });
    window.dispatchEvent(new Event('athena:script-visual-context'));
  }, [raw, step, presentationTitle, pageOffset, totalScenes, video]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => {
      if (step + 1 >= frames.length) setPlaying(false);
      else setStep(value => value + 1);
    }, VISUAL_BUILD_INTERVAL_MS);
    return () => { clearTimeout(timer); };
  }, [playing, step, frames.length]);
  return <section className="kh-script-visuals" contentEditable={false} aria-label="Section visuals"
    data-visual-section={section.id} data-visual-scene={current?.scene.id ?? ''}>
    <div className="kh-script-visuals__actions">
      <span>Visuals</span>
      {plan && <button type="button" disabled={!!error} onClick={() => {
        if (playing) setPlaying(false);
        else { setStep(0); setPlaying(true); }
      }}>{playing ? 'Pause preview' : 'Play preview'}</button>}
      {plan && <span>{current?.scene.presenterLayout && current.scene.template !== 'close' && !current.scene.composition?.deck ? 'Presenter layout' : 'Full frame'}</span>}
      {ask && <button type="button" onClick={() => { ask(current?.scene.id); }}>Ask Athena to {raw ? 'update' : 'create'}</button>}
    </div>
    {error ? <p role="alert">{error}</p> : plan
      ? <><div ref={frame} className="kh-script-visuals__stage" role="img" aria-label={[
          current?.scene.title, current?.scene.subtitle, current?.scene.visualSummary, current?.scene.artwork?.description, current?.scene.imageAlt,
          current?.scene.html ? current.scene.theme === 'imagine' ? 'Custom Imagine slide by Ariadne.' : 'Animated Freeform slide by Ariadne.'
            : current?.scene.svg ? 'Freeform slide drawn by Ariadne.'
          : current?.scene.theme === 'imagine' ? brand?.lockup ? `${brand.lockupAlt || 'Brand logos'}, upper-right.` : ''
          : current?.scene.brandMark === 'ibm-8bar' || current?.scene.template === 'close'
            || (totalScenes ?? plan.scenes.length) > 0 && current && pageOffset + plan.scenes.findIndex(scene => scene.id === current.scene.id) + 1 === (totalScenes ?? plan.scenes.length)
            ? brand?.closingMark ? `White ${brand.closingMarkAlt || 'brand mark'}, transparent background, lower-right.` : '' : '',
          current?.scene.presenterLayout && current.scene.template !== 'close' && !current.scene.composition?.deck ? `Presenter layout: lower-right video mode ${video.mode}; camera status ${video.status}. Preview never captures camera video.` : '',
          current?.scene.template === 'close' ? 'Thank you' : '',
          ...(current?.scene.composition?.deck ? visualDeckText(current.scene.composition.deck, current.revealed)
            : current?.scene.composition
            ? current.scene.composition.nodes.filter(node => node.reveal <= current.revealed).map(node => [node.label, node.detail].filter(Boolean).join(': '))
            : current?.scene.items.slice(0, current.revealed).map(item => [item.label, item.detail].filter(Boolean).join(': ')) ?? []),
        ].filter(Boolean).join('. ')} />
        <p>{stale ? 'The script changed after these visuals were designed. They still present; ask Athena to update them when you choose.' : 'Preview only. Live reveals follow the Elgato reading position.'}</p>
        {current?.scene.composition?.nodes.some(node => node.kind === 'image') && <p>
          This saved scene uses the older inset-image composition. Ask Athena to redesign it to separate header imagery from animated explanations.
        </p>}</>
      : <p>No visuals yet. Ariadne can explain this section through concepts, key messages and progressive animation.</p>}
  </section>;
}
