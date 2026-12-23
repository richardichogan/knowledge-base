import React from 'react';
import { createReactInlineContentSpec } from '@blocknote/react';
import { useQuery } from '@tanstack/react-query';
import { useOpenAppPath } from '../chat/chatLinks';
import { entityLinkHref, type EntityLinkType } from './entityLinks';
import { entityLinkQuery, linkLabel } from './linkLabels';
import { openLinkPreview } from './linkPreview';

function EntityMention({ type, id, originalText }: { type: EntityLinkType; id: string; originalText: string }): React.ReactElement {
  const navigate = useOpenAppPath();
  const { data, error, isPending } = useQuery(entityLinkQuery(type, id));
  const text = type === 'person' && originalText
    ? originalText
    : error ? 'Link lookup failed' : isPending ? originalText || `Loading ${type}...` : data?.title ?? `Unavailable ${type}`;
  return <span className="note-mention-wrap" contentEditable={false}>
    <a className={`note-mention${!data ? ' note-mention--unavailable' : ''}`}
      href={data?.href ?? entityLinkHref(type, id)} aria-disabled={!data}
      title={error ? 'Could not look up this link. Reopen the note to retry.' : !isPending && !data ? `Unavailable ${type}` : undefined}
      onClick={event => {
        if (!data || (!event.metaKey && !event.ctrlKey && !event.shiftKey && event.button === 0)) {
          event.preventDefault();
          if (data && !openLinkPreview(data)) {
            if (/^https?:\/\//i.test(data.href)) window.open(data.href, '_blank', 'noopener,noreferrer');
            else navigate(data.href);
          }
        }
      }}>{text}</a>
  </span>;
}

function externalLink(type: EntityLinkType, id: string, originalText = ''): React.ReactElement {
  return <a href={new URL(entityLinkHref(type, id), window.location.origin).href}>
    {type === 'person' && originalText ? originalText : linkLabel(type, id)}
  </a>;
}

export const noteMentionSpec = createReactInlineContentSpec({
  type: 'noteMention',
  propSchema: { noteId: { default: '' }, originalText: { default: '' } },
  content: 'none',
}, {
  render: ({ inlineContent }) => <EntityMention type="note" id={inlineContent.props.noteId} originalText={inlineContent.props.originalText} />,
  toExternalHTML: ({ inlineContent }) => externalLink('note', inlineContent.props.noteId),
});

export const entityMentionSpec = createReactInlineContentSpec({
  type: 'entityMention',
  propSchema: { entityType: { default: 'spark', values: ['spark', 'diagram', 'project', 'task', 'usecase', 'article', 'person', 'company'] }, entityId: { default: '' }, originalText: { default: '' } },
  content: 'none',
}, {
  render: ({ inlineContent }) => <EntityMention type={inlineContent.props.entityType} id={inlineContent.props.entityId} originalText={inlineContent.props.originalText} />,
  toExternalHTML: ({ inlineContent }) => externalLink(inlineContent.props.entityType, inlineContent.props.entityId, inlineContent.props.originalText),
});
