import React from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PodcastPrepCard } from '../src/components/today/PodcastPrepCard';
import { DayCheckinBanner } from '../src/features/plan/DayCheckin';
import { api } from '../src/services/api';
import type { PodcastPrepStatus } from '../src/types/podcastPrep';
import type { ApiResponse } from '../src/types/apiResponse';
import '../src/styles/global.scss';

const success = <T,>(data: T): ApiResponse<T> => ({ success: true, data });
const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
function ukDateOffset(days: number): string {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
  const date = new Date(`${today}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
const firstRecording = ukDateOffset(7);
let data: PodcastPrepStatus = {
  scheduledRecording: firstRecording, nextRecording: firstRecording,
  researchFrom: ukDateOffset(0), researchThrough: firstRecording, oneOffOverride: false,
  settingsRevision: 0,
  scheduleWarning: null, latestBrief: null,
  run: { recordingDate: firstRecording, status: 'ready', sessionId: '11111111-1111-4111-8111-111111111111',
    outputId: null, generatedAt: null, warnings: ['Prior episode transcript unavailable.'], error: null, attempts: 1 },
};
let generations = 0;
let saves = 0;
const generationCount = (): number => generations;
const saveCount = (): number => saves;
api.getPodcastPrep = async () => success(structuredClone(data));
api.getDayCheckin = async () => success({
  day: '2026-10-15', hour: 17, status: null, completedToday: [],
  items: [{ id: 'fixture-task', title: 'Settle the plan', status: 'backlog', priority: 'normal',
    projectId: '', dueDate: '2026-10-15', rescheduleCount: 0 }],
});
api.savePodcastPrepSettings = async (settings) => {
  saves++;
  data = {
    ...data, scheduledRecording: settings.scheduledRecording, nextRecording: settings.recordingDate,
    researchFrom: settings.researchFrom, researchThrough: settings.researchThrough,
    oneOffOverride: true, settingsRevision: settings.expectedRevision + 1,
  };
  return success(structuredClone(data));
};
api.generatePodcastPrep = async () => {
  generations++;
  data.run!.status = 'running';
  return success(structuredClone(data));
};
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={qc}><div style={{ padding: 12 }}>
    <DayCheckinBanner /><PodcastPrepCard />
  </div></QueryClientProvider>,
);
function check(condition: unknown, label: string): asserts condition {
  if (!condition) throw new Error(label);
}
async function waitFor(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('Podcast fixture did not reach the expected state');
}
function button(label: string): HTMLButtonElement {
  const found = [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === label);
  check(found, `Missing button: ${label}`);
  return found;
}
async function refresh(): Promise<void> {
  await qc.invalidateQueries({ queryKey: ['podcast-prep'] });
  await new Promise(resolve => setTimeout(resolve, 50));
}
declare global { interface Window { runPodcastPrepChecks: () => Promise<string[]> } }
window.runPodcastPrepChecks = async () => {
  await waitFor(() => document.querySelector('.day-checkin-banner') !== null
    && document.querySelector('.podcast-prep input[type="date"]') !== null);
  const checkin = document.querySelector<HTMLElement>('.day-checkin-banner')!;
  const podcast = document.querySelector<HTMLElement>('.podcast-prep')!;
  const checkinBounds = checkin.getBoundingClientRect();
  const podcastBounds = podcast.getBoundingClientRect();
  check(Math.abs(checkinBounds.left - podcastBounds.left) < 1
    && Math.abs(checkinBounds.right - podcastBounds.right) < 1,
  'Podcast preparation remains aligned within Today on desktop and mobile');
  check(!document.querySelector('.podcast-prep-notification'), 'No global ready notification is rendered');
  check(document.body.textContent?.includes('research limitations'), 'Flags limited research');
  check(document.documentElement.scrollWidth <= innerWidth + 1, 'Fits the desktop/mobile width');
  const dates = [...document.querySelectorAll<HTMLInputElement>('.podcast-prep input[type="date"]')];
  const changeDate = (input: HTMLInputElement, value: string): void => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  changeDate(dates[0]!, ukDateOffset(10));
  changeDate(dates[1]!, ukDateOffset(3));
  changeDate(dates[2]!, ukDateOffset(10));
  await waitFor(() => !button('Save date changes').disabled);
  button('Save date changes').click();
  await waitFor(() => saveCount() === 1 && document.body.textContent?.includes('Date changes saved for this recording.') === true);
  check(data.nextRecording === ukDateOffset(10) && data.researchFrom === ukDateOffset(3)
    && data.researchThrough === ukDateOffset(10), 'Saves the one-off recording and custom inclusive research dates');
  check(generationCount() === 0, 'Saving dates does not start research');
  button('Prepare now').click();
  await waitFor(() => document.body.textContent?.includes('Researching fresh topics') === true);
  check(button('Preparing...').disabled && generationCount() === 1, 'Running preparation cannot be triggered twice');
  data.run!.status = 'failed';
  data.run!.error = 'Research unavailable';
  await refresh();
  check(document.body.textContent?.includes('Research unavailable'), 'Research failure is explicit');
  check(!button('Retry preparation').disabled, 'Failure has an explicit retry action');
  data.scheduleWarning = 'The saved recording date is not a Friday.';
  await refresh();
  check(button('Retry preparation').disabled, 'Misconfigured recording schedule blocks generation');
  return ['Today-only preparation', 'one-off recording/research dates', 'save does not start research', 'duplicate protection', 'visible failure', 'schedule warning', 'mobile width'];
};
