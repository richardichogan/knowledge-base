import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prepareHtmlSource, wantsHtmlSource } from '../src/components/athena/renderReply';

test('repairs the single-backtick HTML blocks seen in Athena chat', () => {
  const raw = 'Here it is:\n\n`html\n<p>Hello <a href="https://example.com">link</a></p>\n`\n\nDone.';
  assert.equal(prepareHtmlSource(raw, true), 'Here it is:\n\n```html\n<p>Hello <a href="https://example.com">link</a></p>\n```\n\nDone.');
});

test('keeps unfenced HTML source literal while leaving ordinary rich text alone', () => {
  const raw = 'Actual HTML:\n\n<p>Hello</p>\n\n<p>World</p>\n\nDone.';
  assert.equal(prepareHtmlSource(raw, true), 'Actual HTML:\n\n```html\n<p>Hello</p>\n\n<p>World</p>\n```\n\nDone.');
  assert.equal(prepareHtmlSource(raw, false), raw);
  const fenced = '```html\n<p>Hello</p>\n```';
  assert.equal(prepareHtmlSource(fenced, true), fenced);
});

test('recognises source requests and corrections without changing preview requests', () => {
  assert.equal(wantsHtmlSource('Give me the Spotify HTML', ''), true);
  assert.equal(wantsHtmlSource('You did the same thing', 'Here is the actual HTML:'), true);
  assert.equal(wantsHtmlSource('Show me a rendered HTML preview', 'Here is the actual HTML:'), false);
  assert.equal(wantsHtmlSource('HTML as plain text, not rendered', ''), true);
  assert.equal(wantsHtmlSource('Summarise this', 'Here is the summary:'), false);
});
