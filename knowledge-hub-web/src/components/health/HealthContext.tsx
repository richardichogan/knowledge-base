/**
 * Context sizes in Health (docs/specs/athena-context-management.md): one turn's request by context layer in the
 * trace explorer, and the window's aggregates in Turn measurements. Tokens are o200k estimates.
 */
import React from 'react';
import { InlineLoading } from '@carbon/react';
import type { UseQueryResult } from '@tanstack/react-query';
import type { HealthContextLayer, HealthContextManifest, HealthContextSizes, HealthSelectionEvent, HealthTraceContext } from '../../services/api';
import { DataNotice } from '../DataNotice';
import { HealthDataTable } from './HealthDataTable';

const number = new Intl.NumberFormat('en-GB');
const measured = (value: number | null): string => value === null ? 'Not measured' : number.format(Math.round(value));

const LAYERS: HealthContextLayer[] = ['core', 'situational', 'tools', 'memory', 'working', 'history', 'page'];
const LAYER_LABELS: Readonly<Record<string, string>> = {
  core: 'Core instructions', situational: 'Situational guidance', tools: 'Tools', memory: 'Long-term memory',
  working: 'Working state', history: 'History', page: 'Page and retrieved content', message: 'Your message',
};
const layerLabel = (layer: string): string => LAYER_LABELS[layer] ?? layer;

const BudgetUse: React.FC<{ tokens: number; budget: number }> = ({ tokens, budget }) => {
  const share = budget > 0 ? 100 * tokens / budget : 0;
  return <span className={`kh-health__budget${tokens > budget ? ' kh-health__budget--over' : ''}`}>
    <span className="kh-health__budget-track" aria-hidden="true"><span style={{ width: `${Math.min(100, share)}%` }} /></span>
    <span>{Math.round(share)}%</span>
  </span>;
};

const ManifestDetail: React.FC<{ sequence: number; manifest: HealthContextManifest; numbered: boolean }> = ({ sequence, manifest, numbered }) => {
  const caption = numbered ? `event ${sequence}` : 'this turn';
  const items = [...manifest.items].sort((a, b) => b.tokens - a.tokens);
  const calls = manifest.rounds.length;
  return <>
    <p className="kh-health__note">
      {numbered && `Event ${sequence} · `}Whole request {number.format(manifest.totalTokens)} tokens · {calls} model {calls === 1 ? 'call' : 'calls'} · {manifest.enforced ? 'Budgets enforced' : 'Budgets reported, not enforced'}
      {' '}<span className={`kh-health__tag${manifest.complete ? '' : ' kh-health__tag--warning'}`}>{manifest.complete ? 'Fully counted' : 'Partly counted'}</span>
      {manifest.documentReview && <>{' '}<span className="kh-health__tag">Document review</span></>}
    </p>
    <HealthDataTable label={`Context layers, ${caption}`}
      headers={<tr><th>Layer</th><th>Tokens</th><th>Budget</th><th>Share of budget</th><th>Status</th></tr>}
      rows={[
        ...LAYERS.map(layer => {
          const size = manifest.layers[layer];
          return <tr key={layer}><td>{layerLabel(layer)}</td>
            {size ? <>
              <td>{number.format(size.tokens)}</td><td>{number.format(size.budget)}</td>
              <td><BudgetUse tokens={size.tokens} budget={size.budget} /></td>
              <td><span className={`kh-health__tag kh-health__tag--${size.over ? 'warning' : 'pass'}`}>{size.over ? 'Over budget' : 'Within budget'}</span></td>
            </> : <td colSpan={4}>Not measured</td>}
          </tr>;
        }),
        <tr key="message"><td>{layerLabel('message')}</td><td>{number.format(manifest.messageTokens)}</td><td colSpan={3}>No budget</td></tr>,
        <tr key="whole"><td><strong>Whole request</strong></td><td><strong>{number.format(manifest.totalTokens)}</strong></td><td colSpan={3}>Every layer plus your message</td></tr>,
      ]} />
    {!manifest.complete && <p className="kh-health__note">Partly counted: part of this request could not be counted or labelled, so the sizes above are a lower bound.</p>}
    <details className="kh-health__details">
      <summary>Context items, largest first ({number.format(items.length)})</summary>
      <p className="kh-health__note">Each part of the request, the layer it counts towards and the model call that first sent it. Tool definitions are counted per call in Model calls.</p>
      <HealthDataTable label={`Context items, ${caption}`}
        headers={<tr><th>Layer</th><th>Source</th><th>Detail</th><th>Call</th><th>Count</th><th>Tokens</th><th>Images</th></tr>}
        rows={items.map(item => <tr key={JSON.stringify([item.layer, item.source, item.placement, item.round, item.detail ?? null])}>
          <td>{layerLabel(item.layer)}</td><td>{item.source.replaceAll('-', ' ')}</td><td>{item.detail ?? 'None'}</td>
          <td>{item.round}</td><td>{number.format(item.count)}</td><td>{number.format(item.tokens)}</td><td>{number.format(item.images)}</td>
        </tr>)} />
    </details>
    <HealthDataTable label={`Model calls, ${caption}`}
      headers={<tr><th>Call</th><th>Messages</th><th>Tools offered</th><th>Tool definition tokens</th><th>Our estimate</th><th>Provider prompt tokens</th><th>Cached by provider</th></tr>}
      rows={manifest.rounds.map(round => <tr key={round.round}>
        <td>{round.round}</td><td>{number.format(round.messages)}{round.added > 0 ? ` (+${number.format(round.added)})` : ''}</td>
        <td>{number.format(round.tools)}</td><td>{number.format(round.schemaTokens)}</td><td>{number.format(round.estimatedTokens)}</td>
        <td>{round.provider ? number.format(round.provider.promptTokens) : 'Not reported'}</td>
        <td>{round.provider ? number.format(round.provider.cachedTokens) : 'Not reported'}</td>
      </tr>)} />
  </>;
};

const SECTION_LABELS: Readonly<Record<string, string>> = { rules: 'Rule', memory: 'Saved fact', preferences: 'Preference', examples: 'Liked reply' };

const SentTag: React.FC<{ kept: boolean; left?: string }> = ({ kept, left = 'Left out' }) =>
  <span className={`kh-health__tag kh-health__tag--${kept ? 'pass' : 'warning'}`}>{kept ? 'Sent' : left}</span>;

/** What selection chose for one pass: page and workstream, conditioned guidance, saved records and tool families. */
const SelectionDetail: React.FC<{ events: HealthSelectionEvent[]; numbered: boolean }> = ({ events, numbered }) => {
  const selection = events.find(event => event.kind === 'context.selection');
  const memory = events.find(event => event.kind === 'context.memory');
  const tools = events.find(event => event.kind === 'context.tools');
  const caption = numbered ? `event ${events[0]?.sequence ?? 0}` : 'this turn';
  const flags = selection?.kind === 'context.selection' ? selection.payload : undefined;
  const guidance = flags?.guidanceSections;
  const sections = guidance?.sections ?? [];
  const items = memory?.kind === 'context.memory' ? memory.payload.items ?? [] : [];
  const scopeRow = (label: string, unrelated: boolean | undefined, would: boolean | undefined, excluded: boolean | undefined) =>
    <tr key={label}><td>{label}</td><td>{unrelated ? 'Judged unrelated' : 'Related or not judged'}</td>
      <td>{excluded ? <SentTag kept={false} /> : would ? <span className="kh-health__tag kh-health__tag--warning">Would leave out</span> : <SentTag kept />}</td></tr>;
  return <>
    {numbered && <p className="kh-health__note">From event {events[0]?.sequence}</p>}
    {flags && <>
      <p className="kh-health__note">Context selection {flags.enabled ? 'was on' : 'was off: everything was sent, and the table shows what it would have left out'}.</p>
      <HealthDataTable label={`Page and workstream, ${caption}`}
        headers={<tr><th>Context</th><th>Judgement</th><th>Decision</th></tr>}
        rows={[scopeRow('Page in view', flags.pageUnrelated, flags.pageWouldExclude, flags.pageExcluded),
          scopeRow('Active workstream', flags.workstreamUnrelated, flags.workstreamWouldExclude, flags.workstreamExcluded)]} />
    </>}
    {guidance && <details className="kh-health__details">
      <summary>Conditioned guidance sections: {number.format(guidance.kept)} sent, {number.format(guidance.dropped)} left out</summary>
      {sections.length === 0
        ? <p className="kh-health__note">{guidance.kept + guidance.dropped === 0 ? 'No guidance section had conditions this turn.' : 'This turn recorded counts only, not the sections.'}</p>
        : <HealthDataTable label={`Guidance sections, ${caption}`}
          headers={<tr><th>Settings entry</th><th>Conditions</th><th>Opening words</th><th>Decision</th></tr>}
          rows={[...sections].sort((a, b) => Number(a.kept) - Number(b.kept)).map((section, index) =>
            <tr key={`${section.entry}-${index}`}><td>{section.entry}</td><td>{section.when}</td><td>{section.preview}</td><td><SentTag kept={section.kept} /></td></tr>)} />}
    </details>}
    {memory?.kind === 'context.memory' && <details className="kh-health__details">
      <summary>Saved rules, preferences and facts: {number.format(memory.payload.kept)} sent, {number.format(memory.payload.withheld)} withheld (budget {number.format(memory.payload.budget)} tokens)</summary>
      {items.length === 0
        ? <p className="kh-health__note">This turn recorded counts only, not the records.</p>
        : <HealthDataTable label={`Saved records, ${caption}`}
          headers={<tr><th>Type</th><th>Scope</th><th>Content</th><th>Tokens</th><th>Reason</th><th>Decision</th></tr>}
          rows={items.map(item => <tr key={item.id}><td>{SECTION_LABELS[item.section] ?? item.section}</td><td>{item.scope}</td>
            <td>{item.preview}</td><td>{number.format(item.tokens)}</td><td>{item.reason}</td><td><SentTag kept={item.kept} left="Withheld" /></td></tr>)} />}
    </details>}
    {tools?.kind === 'context.tools' && <p className="kh-health__note">
      Tools: {number.format(tools.payload.before)} tokens with every routed family, {number.format(tools.payload.tokens)} sent (budget {number.format(tools.payload.budget)}).
      {' '}{tools.payload.dropped.length === 0 ? 'No tool family was left out.' : `Left out for budget: ${tools.payload.dropped.join(', ')}.`}
    </p>}
  </>;
};

/** Selection events grouped by conversation pass: each pass starts with a context.selection event. */
const selectionPasses = (events: HealthSelectionEvent[]): HealthSelectionEvent[][] => {
  const passes: HealthSelectionEvent[][] = [];
  for (const event of events) {
    if (event.kind === 'context.selection' || passes.length === 0) passes.push([]);
    passes.at(-1)!.push(event);
  }
  return passes;
};

export const TraceContextSection: React.FC<{ context: UseQueryResult<HealthTraceContext> }> = ({ context }) => {
  const data = context.data;
  const passes = selectionPasses(data?.selection ?? []);
  return <>
    <h3>Context</h3>
    <p className="kh-health__note">What this turn sent the model, by context layer, in o200k token estimates. The provider&apos;s own counts are shown per model call when it reported them.</p>
    {context.isPending && <InlineLoading description="Loading context" />}
    {context.isError && <DataNotice title="Context unavailable" error={context.error} onRetry={() => { void context.refetch(); }} busy={context.isFetching} />}
    {data?.manifests.length === 0 && <p>No context manifest was recorded for this turn. Turns before measurement began have none.</p>}
    {data && data.manifests.length > 0 && <>
      <div className="kh-health__evaluation-check">
        <strong>{data.check.criterion.replaceAll('_', ' ')}</strong><span className={`kh-health__tag kh-health__tag--${data.check.verdict}`}>{data.check.verdict}</span>
        <p>{data.check.reason}</p><small>Evidence events: {data.check.evidenceSequences.join(', ') || 'None'}</small>
      </div>
      {data.manifests.map(entry => <ManifestDetail key={entry.sequence} sequence={entry.sequence} manifest={entry.manifest} numbered={data.manifests.length > 1} />)}
    </>}
    {data && <>
      <h3>Selection</h3>
      <p className="kh-health__note">What this turn chose to send and leave out, and why: the page and workstream, conditioned guidance sections, saved records and tool families.</p>
      {passes.length === 0
        ? <p>No selection decisions were recorded for this turn.</p>
        : passes.map(pass => <SelectionDetail key={pass[0]!.sequence} events={pass} numbered={passes.length > 1} />)}
    </>}
  </>;
};

export const ContextSizeData: React.FC<{ context: HealthContextSizes }> = ({ context }) => {
  const { provider } = context;
  return <>
    <h3>Request size by context layer</h3>
    {context.measuredTurns === 0
      ? <p className="kh-health__empty">No turn in this window has a context measurement. Turns before measurement began are excluded.</p>
      : <>
        <p className="kh-health__note">The largest request of each of {number.format(context.measuredTurns)} measured turns, in o200k token estimates. Turns under context selection leave optional content out to fit the budgets; content that is never left out can still exceed them.</p>
        <HealthDataTable label="Request size by context layer"
          headers={<tr><th>Layer</th><th>Budget</th><th>Median tokens</th><th>95th percentile tokens</th><th>Turns over budget</th></tr>}
          rows={[
            ...context.layers.map(row => <tr key={row.layer}><td>{layerLabel(row.layer)}</td>
              <td>{number.format(row.budget)}{row.layer === 'page' ? ` (${number.format(context.documentReviewPageBudget)} for document reviews)` : ''}</td>
              <td>{measured(row.medianTokens)}</td><td>{measured(row.p95Tokens)}</td><td>{number.format(row.overBudgetTurns)}</td></tr>),
            <tr key="whole"><td><strong>Whole request</strong></td><td>No budget</td>
              <td>{measured(context.whole.medianTokens)}</td><td>{measured(context.whole.p95Tokens)}</td>
              <td>{number.format(context.overBudgetTurns)} (any layer)</td></tr>,
          ]} />
        <p className="kh-health__note">{provider.reportedTurns === 0
          ? 'The provider reported no prompt token counts for these turns, so our estimates cannot be compared with its counts.'
          : `Over the ${number.format(provider.reportedTurns)} turns where the provider reported its own count for the same request: our median estimate ${measured(provider.medianEstimateTokens)} tokens; the provider's median prompt ${measured(provider.medianPromptTokens)} tokens and median cached ${measured(provider.medianCachedTokens)} tokens.`}</p>
      </>}
  </>;
};
