import React from 'react';
import { createReactBlockSpec } from '@blocknote/react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { diagramPictureSvg, loadDiagramPicture } from './diagramPicture';

export const DIAGRAM_BLOCK_TYPE = 'diagram';

function DiagramPicture({ canvasId, pageId, onPage }: {
  canvasId: string; pageId: string; onPage: (pageId: string) => void;
}): React.ReactElement {
  const navigate = useNavigate();
  const picture = useQuery({
    queryKey: ['note-diagram-picture', canvasId],
    queryFn: () => loadDiagramPicture(canvasId),
    staleTime: 5_000,
    refetchOnWindowFocus: true,
  });
  const svg = useQuery({
    queryKey: ['note-diagram-svg', canvasId, pageId, picture.dataUpdatedAt],
    queryFn: () => diagramPictureSvg(picture.data!, pageId),
    enabled: picture.data !== undefined,
  });
  if (picture.isError) return <div className="kh-diagram-block kh-diagram-block--status" role="alert">
    This diagram could not be loaded. It may have been deleted.
  </div>;
  if (picture.data === undefined || svg.data === undefined) {
    return <div className="kh-diagram-block kh-diagram-block--status" role="status">Loading diagram...</div>;
  }
  return <div className="kh-diagram-block" contentEditable={false}>
    <div className="kh-diagram-block__bar">
      <span className="kh-diagram-block__title">{picture.data.title}</span>
      {picture.data.pages.length > 1 && <select className="kh-diagram-block__page" aria-label="Diagram page"
        value={pageId} onChange={event => { onPage(event.target.value); }}>
        <option value="">All pages</option>
        {picture.data.pages.map(page => <option key={page.id} value={page.id}>{page.name}</option>)}
      </select>}
    </div>
    <button type="button" className="kh-diagram-block__picture" aria-label={`Open diagram ${picture.data.title}`}
      onClick={() => { void navigate(`/think?mapId=${canvasId}`); }}
      // The SVG is generated locally from the saved diagram by diagramSvg.
      dangerouslySetInnerHTML={{ __html: svg.data }} />
  </div>;
}

export const diagramBlockSpec = createReactBlockSpec(
  {
    type: DIAGRAM_BLOCK_TYPE,
    propSchema: { canvasId: { default: '' }, pageId: { default: '' } },
    content: 'none',
  },
  {
    render: ({ block, editor }) => <DiagramPicture canvasId={block.props.canvasId} pageId={block.props.pageId}
      onPage={pageId => { editor.updateBlock(block, { props: { pageId } }); }} />,
    toExternalHTML: ({ block }) => <p>{`[Diagram ${block.props.canvasId}]`}</p>,
  },
)();
