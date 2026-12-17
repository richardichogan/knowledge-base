import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Select } from '@carbon/react';
import { groupProjectsByParent, ProjectOptions } from '../src/components/ProjectOptions';
import { CONTENT_TYPE_GROUPS, CONTENT_TYPE_OPTIONS } from '../src/notes/constants';
import { projectPickerProjects as projects } from './projectPickerFixtures';

test('projects are grouped Acme, Northwind, Personal, then ungrouped, alphabetically within each', () => {
  const groups = groupProjectsByParent(projects);
  assert.deepEqual(groups.map((group) => [group.label, group.projects.map((p) => p.id)]), [
    ['Acme', ['imagine', 'woodgrove']],
    ['Northwind', ['fabrikam']],
    ['Personal', ['blog-site', 'personal']],
    ['Other', ['stray']],
  ]);
});

test('archived and completed projects stay hidden unless they are the current selection', () => {
  const acme = groupProjectsByParent(projects, ['orion', 'vega'])[0];
  assert.deepEqual(acme?.projects.map((p) => p.id), ['imagine', 'orion', 'vega', 'woodgrove']);
});

test('legacy choices retain their IDs and paused projects remain selectable without mutating input', () => {
  const items = [
    { id: 'personal', name: 'Personal / unassigned', groupName: 'Personal' },
    { ...projects[0]!, lifecycleState: 'paused' as const },
    { id: 'legacy-id', name: 'Legacy / unknown project: legacy-id' },
  ];
  const before = structuredClone(items);
  assert.deepEqual(groupProjectsByParent(items).map(group => [group.label, group.projects.map(p => p.id)]), [
    ['Northwind', ['fabrikam']], ['Personal', ['personal']], ['Other', ['legacy-id']],
  ]);
  assert.deepEqual(items, before);
});

test('native and Carbon project selectors render the same groups and retain archived selections', () => {
  for (const component of ['select', Select] as const) {
    const html = renderToStaticMarkup(createElement(component, {
      id: 'project-picker', value: 'orion', onChange: () => undefined,
      ...(component === 'select' ? {} : { labelText: 'Project' }),
    }, createElement(ProjectOptions, { projects, selected: 'orion' })));
    assert.deepEqual([...html.matchAll(/<optgroup[^>]+label="([^"]+)"/g)].map(match => match[1]),
      ['Acme', 'Northwind', 'Personal', 'Other']);
    assert.match(html, /value="orion" selected=""/);
    assert.doesNotMatch(html, /value="vega"/);
    assert.match(html, /value="personal">General/);
  }
});

test('every content type sits in exactly one group and keeps its stored id', () => {
  const grouped = CONTENT_TYPE_GROUPS.flatMap((group) => group.options.map((option) => option.id));
  assert.equal(grouped.length, CONTENT_TYPE_OPTIONS.length);
  assert.deepEqual([...grouped].sort(), [
    'architecture', 'blog', 'daily-reflection', 'deal-desk', 'definition', 'deliverable-brief', 'design', 'email-draft', 'meeting', 'newsletter', 'note', 'podcast', 'podcast-episode', 'podcast-show-notes',
    'project', 'research', 'script', 'spec', 'use-case',
  ]);
});
