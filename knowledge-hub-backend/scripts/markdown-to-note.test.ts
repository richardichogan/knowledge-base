import assert from 'node:assert/strict';
import { test } from 'node:test';
import { textToBlocks } from '../src/ai/markdownToNoteBlocks.js';
import { imagineTemplate as IMAGINE_DEMO_BRIEF_TEMPLATE } from './skill-test-fixture.js';
import { checkEditsAgainstNote, countReplaceEvery, projectedNoteMarkdown, validateNoteEdits } from '../src/ai/noteEdits.js';
import { checkScriptLength, parseScriptDuration } from '../src/ai/scriptLength.js';
import { blocksToTextWithImages } from '../src/utils/noteContent.js';
import { scriptSectionMarkdown, spokenScriptSections } from '../src/utils/scriptNoteContent.js';

test('a whole-note replacement is reviewed with the note title the editor keeps, never a duplicate of it', () => {
  const blocks = [{ type: 'heading', props: { level: 1 }, content: [{ text: 'Plan' }] },
    { type: 'paragraph', content: [{ text: 'Old body.' }] }];
  for (const markdown of ['New body.', '# Plan\n\nNew body.', 'Plan\n\nNew body.', '## Plan\n\nNew body.', '**Plan**\n\nNew body.']) {
    const { edits } = validateNoteEdits([{ action: 'replace_all', markdown }]);
    assert.equal(projectedNoteMarkdown(edits, blocks), '# Plan\n\nNew body.', markdown);
  }
});

test('a script written with numbered or bold section titles becomes one section card per title', () => {
  const sections = '## Opening\nSpeak.\n\n## Close\nEnd.';
  assert.equal(scriptSectionMarkdown('1. Opening\nSpeak.\n\n2. Close\nEnd.'), sections);
  assert.equal(scriptSectionMarkdown('**Opening**\nSpeak.\n\n**Close:**\nEnd.'), sections);
  for (const unchanged of [sections, 'Steps:\n1. Open the app\n2. Sign in', '1. Opening\nSpeak.\n\n3. Close\nEnd.']) {
    assert.equal(scriptSectionMarkdown(unchanged), unchanged);
  }
});

test('a new Script counts only headed sections that carry spoken text, never its title or a heading-only divider', () => {
  assert.equal(spokenScriptSections('# Pilot\n\n## Opening\n\nThe pilot ran for 6 weeks and cut errors by 30%.'), 1);
  assert.equal(spokenScriptSections('## Opening\n\nSpeak.\n\n## Part two\n\n## Close\n\nEnd.'), 2);
  assert.equal(spokenScriptSections('# Pilot\n\nIntro text.\n\n```\n## not a heading\ncode\n```'), 0);
  assert.equal(spokenScriptSections('# Opening\n\nSpeak.\n\n# Close\n\nEnd.'), 1);
});

test('reviewed whole-word changes agree with the proposal and protect the title', () => {
  const blocks = [{ type: 'heading', props: { level: 1 }, content: [{ text: 'Plan' }] },
    { type: 'paragraph', content: [{ text: 'Plan, Planning, Plan_1, Plan.' }] }];
  const { edits } = validateNoteEdits([{ action: 'replace_every', find: 'Plan', markdown: 'Work', wholeWord: true }]);
  assert.deepEqual(countReplaceEvery(edits, blocks), [{ find: 'Plan', count: 2 }]);
  assert.equal(projectedNoteMarkdown(edits, blocks), '# Plan\n\nWork, Planning, Plan_1, Work.');
});

test('a reviewed table edit shows the table and changes only the cell holding the text', () => {
  const cell = (text: string) => ({ type: 'tableCell', content: [{ type: 'text', text }] });
  const blocks = [{ type: 'heading', props: { level: 1 }, content: [{ text: 'Prep' }] },
    { type: 'table', content: { type: 'tableContent', headerRows: 1, rows: [
      { cells: [cell('Guest'), cell('Status')] }, { cells: [cell('Ana'), cell('Pending')] }, { cells: [cell('Ben'), cell('Pending')] }] } }];
  const { edits } = validateNoteEdits([{ action: 'replace_text', find: 'Pending', markdown: 'Confirmed' }]);
  assert.equal(projectedNoteMarkdown(edits, blocks),
    '# Prep\n\n| Guest | Status |\n| --- | --- |\n| Ana | Confirmed |\n| Ben | Pending |');
});

test('a malformed range cannot silently turn a formatting request into a partial edit', () => {
  for (const invalid of [{ n: 1, to: '3', as: 'h2' }, { n: 2, to: 1, as: 'bullet' }, { n: -1, as: 'quote' }]) {
    const result = validateNoteEdits([{ action: 'format_blocks', layout: [{ n: 0, as: 'h1' }, invalid] }]);
    assert.deepEqual(result.edits, []);
    assert.equal(result.problems.length, 1);
  }
});

test('spoken budgets retain minute ranges and equivalent named and decimal hour requests', () => {
  const range = parseScriptDuration('Write a 30-45 minute script');
  assert.deepEqual(range, { minMinutes: 30, maxMinutes: 45 });
  assert.equal(checkScriptLength(5250, range).targetWords, 5250);
  assert.deepEqual(parseScriptDuration('Write a script for an hour and a half'), { minMinutes: 90, maxMinutes: 90 });
  assert.deepEqual(parseScriptDuration('Write a script for 1.5 hours'), { minMinutes: 90, maxMinutes: 90 });
  assert.equal(parseScriptDuration('I asked 20 minutes ago'), null);
});

test('saved Script cards expose section IDs, presenter directions and bodies', () => {
  const cards = [{ id: 'opening', type: 'heading',
    props: { level: 2, scriptSection: true, scriptDirection: 'Warmly' },
    content: [{ text: 'Opening' }], children: [{ type: 'paragraph', content: [{ text: 'Speak this.' }] }] }];
  assert.equal(blocksToTextWithImages(cards, new Map(), true),
    '## Opening\n[Script section id: opening]\n[Presenter directions (not spoken):\nWarmly\n]\nSpeak this.');
  assert.equal(blocksToTextWithImages(cards, new Map()), 'Opening\nSpeak this.');
});

test('section-direction proposals are no longer accepted', () => {
  const result = validateNoteEdits([{ action: 'set_section_direction', heading: 'Opening', direction: 'Warmly', summary: 'Set direction' }]);
  assert.equal(result.edits.length, 0);
  assert.equal(result.problems.length, 1);
  assert.deepEqual(checkEditsAgainstNote([], [], 0, true), []);
});

test('screenshot regression: consecutive headings and lists become real editor blocks', () => {
  const result = textToBlocks('# IMAGINE: Client Report Assurance\n## High fidelity prototype specification\nVersion: 0.1\n\n## 1. Purpose and outcome\nBuild a prototype.\n\nProvisional assumptions:\n- First assumption\n- Second assumption');
  assert.deepEqual(result.map(block => block.type), ['heading', 'heading', 'paragraph', 'heading', 'paragraph', 'paragraph', 'bulletListItem', 'bulletListItem']);
  assert.equal(result[0]?.type === 'heading' && result[0].props?.level, 1);
  assert.equal(result[1]?.type === 'heading' && result[1].props?.level, 2);
  assert.ok(!JSON.stringify(result).includes('## '));
});

test('complete IMAGINE brief retains nine sections and both native tables', () => {
  const result = textToBlocks(IMAGINE_DEMO_BRIEF_TEMPLATE);
  assert.equal(result.filter(block => block.type === 'heading').length, 11);
  const tables = result.filter(block => block.type === 'table');
  assert.equal(tables.length, 2);
  assert.equal(tables[0]?.content.rows.length, 4);
  assert.equal(tables[1]?.content.rows.length, 5);
  assert.equal(tables[0]?.content.headerRows, 1);
  assert.ok(result.some(block => block.type === 'quote'));
});

test('nested lists, checkboxes, ordered starts, links and combined styles survive', () => {
  const result = textToBlocks('- **Strong and _emphasis_**\n  - Child\n- [x] Completed\n- [ ] Waiting\n\n3. Third\n4. Fourth\n\n[Policy](https://example.test/policy) and ~~obsolete~~ and `a*b`.');
  assert.equal(result[0]?.type, 'bulletListItem');
  const first = result[0];
  assert.ok(first?.type === 'bulletListItem' && first.children?.[0]?.type === 'bulletListItem');
  assert.ok(first?.type === 'bulletListItem' && first.content.some(part => part.type === 'text' && part.styles.bold && part.styles.italic));
  assert.ok(result.some(block => block.type === 'checkListItem' && block.props?.checked === true));
  assert.ok(result.some(block => block.type === 'checkListItem' && block.props?.checked === false));
  assert.ok(result.some(block => block.type === 'numberedListItem' && block.props?.start === 3));
  const paragraph = result.at(-1);
  assert.ok(paragraph?.type === 'paragraph' && paragraph.content.some(part => part.type === 'link' && part.href === 'https://example.test/policy'));
  assert.ok(paragraph?.type === 'paragraph' && paragraph.content.some(part => part.type === 'text' && part.styles.strike));
});

test('code and plain text are preserved; HTML and unsafe URLs do not execute', () => {
  const source = 'Literal **not bold**\n## not heading\n\n```inner\nnested\n```';
  const result = textToBlocks(`~~~~text\n${source}\n~~~~\n\n<script>alert("no")</script>\n\n[bad](javascript:alert%281%29)\n\nPlain paragraph.\nStill here.`);
  const code = result[0];
  assert.equal(code?.type === 'codeBlock' && code.content[0]?.type === 'text' && code.content[0].text, source);
  assert.ok(!JSON.stringify(result).includes('"href":"javascript:'));
  assert.ok(JSON.stringify(result).includes('<script>'));
  assert.deepEqual(textToBlocks(''), []);
  assert.equal(textToBlocks('Plain text')[0]?.type, 'paragraph');
});

test('Markdown entities decode once while code retains literal entity text', () => {
  const result = textToBlocks('A &amp; B &lt; C &amp;amp; `&amp;` [query](https://example.test/?a=1&amp;b=2)');
  const paragraph = result[0];
  assert.ok(paragraph?.type === 'paragraph');
  assert.ok(paragraph.content.some(part => part.type === 'text' && part.text.includes('A & B < C &amp;')));
  assert.ok(paragraph.content.some(part => part.type === 'text' && part.styles.code && part.text === '&amp;'));
  assert.ok(paragraph.content.some(part => part.type === 'link' && part.href === 'https://example.test/?a=1&b=2'));
});
