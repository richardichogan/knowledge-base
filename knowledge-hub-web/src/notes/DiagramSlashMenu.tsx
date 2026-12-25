import React, { useCallback } from 'react';
import { SuggestionMenuController, getDefaultReactSlashMenuItems } from '@blocknote/react';
import { filterSuggestionItems, type BlockNoteEditor } from '@blocknote/core';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../services/api';
import { requireApiData } from '../services/apiError';
import { editorSchema } from './editorSchema';
import { DIAGRAM_BLOCK_TYPE } from './DiagramBlock';

type Editor = BlockNoteEditor<typeof editorSchema.blockSchema, typeof editorSchema.inlineContentSchema, typeof editorSchema.styleSchema>;

/** The "/" menu: BlockNote's own items plus one "Diagram: name" item per saved diagram. */
export function DiagramSlashMenu({ editor, onError }: { editor: Editor; onError: (message: string) => void }): React.ReactElement {
  const qc = useQueryClient();
  const getItems = useCallback(async (query: string) => {
    const defaults = getDefaultReactSlashMenuItems(editor);
    let diagrams: Array<{ title: string; id: string }> = [];
    try {
      const canvases = await qc.fetchQuery({
        queryKey: ['note-diagram-choices'],
        queryFn: async () => requireApiData(await api.listCanvases()),
        staleTime: 15_000,
      });
      diagrams = canvases.filter(canvas => canvas.canvasType === 'diagram' && !canvas.deletedAt)
        .map(canvas => ({ title: canvas.title, id: canvas.id }));
    } catch (error) {
      onError(error instanceof Error ? `Could not list diagrams: ${error.message}` : 'Could not list diagrams.');
    }
    const items = diagrams.map(diagram => ({
      title: `Diagram: ${diagram.title}`,
      subtext: 'Show this diagram, kept up to date',
      aliases: ['diagram', 'picture', diagram.title],
      group: 'Diagrams',
      onItemClick: () => {
        const current = editor.getTextCursorPosition().block;
        editor.insertBlocks([{ type: DIAGRAM_BLOCK_TYPE, props: { canvasId: diagram.id } }], current, 'after');
      },
    }));
    return filterSuggestionItems([...defaults, ...items], query);
  }, [editor, onError, qc]);
  return <SuggestionMenuController triggerCharacter="/" getItems={getItems} />;
}
