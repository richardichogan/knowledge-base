import { BlockNoteSchema, createBlockSpec, createCodeBlockSpec, createStyleSpecFromTipTapMark, defaultBlockSpecs, defaultInlineContentSpecs, defaultStyleSpecs } from '@blocknote/core';
import { codeBlockOptions } from '@blocknote/code-block';
import { entityMentionSpec, noteMentionSpec } from './EntityMention';
import { passageTagStyles } from './passageTags';
import { diagramBlockSpec } from './DiagramBlock';
import { scriptCueSpec } from './ScriptCue';
import { scriptHeadingSpec } from './ScriptSection';
import { sourceCaptionSpec } from './SourceCaption';

const codeBlockSpec = createCodeBlockSpec(codeBlockOptions);
// Set this before mounting: mutating code marks afterwards feeds ProseMirror's DOM observer.
const { extensions: codeStyleExtensions, ...codeStyleSpec } = createStyleSpecFromTipTapMark(
  defaultStyleSpecs.code.implementation.mark.configure({ HTMLAttributes: { spellcheck: 'false' } }), 'boolean',
);
type NormalizedStyleSpecs<T extends Record<string, { extensions?: unknown }>> = {
  [K in keyof T]: Omit<T[K], 'extensions'> & (undefined extends T[K]['extensions']
    ? { extensions?: Exclude<T[K]['extensions'], undefined> }
    : {});
};
const normalizedDefaultStyleSpecs = Object.fromEntries(Object.entries(defaultStyleSpecs).map(([name, style]) => {
  const { extensions, ...spec } = style;
  return [name, { ...spec, ...(extensions && { extensions }) }];
})) as NormalizedStyleSpecs<typeof defaultStyleSpecs>;
const codeBlockWithSpelling = createBlockSpec(codeBlockSpec.config, {
  ...codeBlockSpec.implementation,
  render(...args) {
    const renderCodeBlock = codeBlockSpec.implementation.render;
    if (!renderCodeBlock) throw new Error('The code block renderer is unavailable.');
    const rendered = renderCodeBlock.call(this, ...args);
    rendered.contentDOM?.setAttribute('spellcheck', 'false');
    return rendered;
  },
}, codeBlockSpec.extensions)();
// Default BlockNote schema with the codeBlock spec swapped for one with shiki
// syntax highlighting and the full supported-language list from
// @blocknote/code-block.
export const editorSchema = BlockNoteSchema.create({
  blockSpecs: {
    ...defaultBlockSpecs,
    heading: scriptHeadingSpec,
    codeBlock: codeBlockWithSpelling,
    sourceCaption: sourceCaptionSpec,
    diagram: diagramBlockSpec,
  },
  inlineContentSpecs: {
    ...defaultInlineContentSpecs,
    noteMention: noteMentionSpec,
    entityMention: entityMentionSpec,
    scriptCue: scriptCueSpec,
  },
  styleSpecs: {
    ...normalizedDefaultStyleSpecs,
    code: { ...codeStyleSpec, ...(codeStyleExtensions && { extensions: codeStyleExtensions }) },
    ...passageTagStyles,
  },
});
