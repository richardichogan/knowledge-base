import assert from 'node:assert/strict';
import { test } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PodcastCampaign, PodcastEpisodeLinks } from '../src/notes/PodcastCampaign';
import type { PodcastCampaignDetail } from '../src/types/podcastCampaign';

const campaign: PodcastCampaignDetail = {
  noteId: 'episode', revision: 1, links: {
    youtube: 'https://youtu.be/abcdefghijk', spotify: 'https://open.spotify.com/episode/abcdefghijklmnopqrstuv',
    apple: 'https://podcasts.apple.com/gb/podcast/test/id12345678?i=12345678',
  },
  plan: {
    title: 'Episode campaign', notes: ['Uses the supplied campaign dates.'], excluded: ['Podcast-account LinkedIn copy is not scheduled.'],
    accounts: { blog: 'blog.example.com', linkedin: 'member', bluesky: 'podcast.bsky.social' }, linkedinName: 'Alex',
    posts: [{ id: 'post', destination: 'bluesky', label: 'Launch discussion', scheduledAt: '2099-01-05T09:00:00Z',
      copy: 'Read the episode discussion.', platform: 'youtube', url: 'https://youtu.be/abcdefghijk', blog: null }],
  },
  sourceRevision: 1, state: 'draft', approvedAt: null, error: null, deliveries: [], issues: [], reviewIssues: [],
  sourceChanged: false, automaticDelivery: false, creation: null, episodeNoteId: null,
};
function render(data: PodcastCampaignDetail, fields = false, recordingTease = false): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(['podcast-campaign', data.noteId], data);
  try {
    return renderToStaticMarkup(<QueryClientProvider client={client}>{fields
      ? <PodcastEpisodeLinks noteId={data.noteId} noteRevision={1} />
      : <PodcastCampaign noteId={data.noteId} noteRevision={1} recordingTease={recordingTease} beforePrepare={async () => true} />}</QueryClientProvider>);
  } finally { client.clear(); }
}
test('episode links are explicit fields, retain the original URLs and explain the channel rules', () => {
  const html = render(campaign, true);
  assert.equal((html.match(/type="url"/g) ?? []).length, 3);
  for (const label of ['YouTube episode URL', 'Spotify episode URL', 'Apple Podcasts episode URL']) assert.ok(html.includes(label));
  assert.ok(html.includes('Save episode links'));
  assert.ok(html.includes('Blog and LinkedIn include all three'));
});
test('created campaign exposes its copy and one scheduling approval', () => {
  const html = render(campaign);
  assert.ok(html.includes('Approve campaign'));
  assert.ok(html.includes('Approve the campaign once'));
  assert.ok(html.includes('Local automatic delivery is off'));
  assert.ok(html.includes('Alex (personal)'));
  assert.ok(html.includes('Read the episode discussion.'));
  assert.ok(html.includes(campaign.links.youtube));
  assert.ok(html.includes('Podcast-account LinkedIn copy is not scheduled.'));
  const blocked = render({ ...campaign, issues: ['Publication date has passed.'] });
  assert.ok(blocked.includes('Scheduling issues'));
  assert.ok(blocked.includes('Publication date has passed.'));
});
test('a transcript teaser requires an explicit send', () => {
  const teaser = { ...campaign, plan: { ...campaign.plan!, recordingTease: true } };
  assert.match(render(teaser, false, true), /Send teaser for scheduling/);
});
test('background creation shows its current step, blocks approval and reports a failure', () => {
  const job = { jobId: 'job', progress: ['Writing the missing Bluesky posts.'], error: null, createdAt: '2026-12-14T09:00:00Z' };
  const running = render({ ...campaign, creation: { ...job, status: 'running' } });
  assert.ok(running.includes('Creating campaign...'));
  assert.ok(running.includes('Current step: Writing the missing Bluesky posts.'));
  assert.match(running, /disabled="">Approve campaign</);
  const failed = render({ ...campaign, creation: { ...job, status: 'failed', error: 'The transcript is missing.' } });
  assert.ok(failed.includes('Campaign creation failed. The transcript is missing.'));
  assert.ok(failed.includes('Refresh campaign from note'));
  assert.doesNotMatch(failed, /disabled="">Approve campaign</);
});
test('open review findings are listed and keep Approve campaign unavailable', () => {
  const reviewOpen = render({ ...campaign, plan: { ...campaign.plan!, reviewRequired: true,
    review: { status: 'fail', fingerprint: 'f', reviewer: 'gpt-6-astra', checkedAt: null, findings: [] } },
  reviewIssues: ['Launch discussion: The quote starts mid-sentence.'] });
  assert.match(reviewOpen, /disabled="">Approve campaign</);
  assert.ok(reviewOpen.includes('The quote starts mid-sentence.'));
  assert.ok(reviewOpen.includes('not ready to schedule'));
});
test('approved campaigns retain pause and receipts but cannot be silently regenerated', () => {
  const html = render({ ...campaign, state: 'approved', approvedAt: '2026-10-27T09:00:00Z', sourceChanged: true });
  assert.ok(html.includes('Pause delivery'));
  assert.ok(html.includes('source edits do not rewrite its posts'));
  assert.ok(!html.includes('Prepare again from note'));
  const lockedLinks = render({ ...campaign, state: 'approved' }, true);
  assert.equal((lockedLinks.match(/disabled=""/g) ?? []).length, 3);
});
test('every post with artwork opens beside its copy and date regardless of destination', () => {
  for (const destination of ['bluesky', 'linkedin', 'blog'] as const) {
    const post = campaign.plan!.posts[0]!;
    const html = render({ ...campaign, plan: { ...campaign.plan!, posts: [{
      ...post, destination,
      asset: { imageId: 'reviewed-image', url: 'https://example.com/image.png', width: 1080, height: 1080,
        alt: 'Reviewed speaker quote card', sourceHash: 'source', contentHash: 'content' },
    }, { ...post, id: 'text-only' }] } });
    assert.match(html, /<details class="notes-podcast__post" open="">/);
    assert.equal((html.match(/class="notes-podcast__post" open=""/g) ?? []).length, 1);
    assert.ok(html.includes('Loading artwork...'));
    assert.ok(html.includes(post.copy));
    assert.ok(html.includes('5 Jan 2099'));
  }
});
