/**
 * services/connectionGraph.ts — read operations for the graph connections layer.
 */
import type { Pool } from 'pg';

type Db = Pick<Pool, 'query'>;

export interface ConnectionEdge {
  edgeId: string;
  edgeType: string;
  confidence: number;
  metadata: Record<string, unknown> | null;
  connectedNode: {
    id: string;
    refId: string;
    refType: string;
    title: string;
    url: string | null;
  };
  createdAt: string;
}

export type ConnectionsResponse = Record<string, ConnectionEdge[]>;

export interface GraphNodeRef { id: string; refId: string; refType: string; title: string; tags: string[] }

export const connectionEdgesSql = `SELECT e.id AS edge_id, e.edge_type, e.confidence, e.metadata, e.created_at,
                n.id AS connected_id, n.ref_id AS connected_ref_id,
                n.ref_type AS connected_ref_type, n.title AS connected_title,
                ci.url AS connected_url
         FROM edges e
         JOIN nodes n ON (
           CASE WHEN e.source_node_id = $1 THEN e.target_node_id ELSE e.source_node_id END
         ) = n.id
         LEFT JOIN content_items ci ON ci.id = CASE
           WHEN n.ref_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN n.ref_id::uuid
           END
           AND n.ref_type IN ('document', 'discover_item', 'commit', 'pull_request', 'issue', 'github_item')
         WHERE e.source_node_id = $1 OR e.target_node_id = $1
         ORDER BY e.confidence DESC, e.created_at DESC`;

/** All edges for a content item, grouped by edge_type; empty when the item has no node. */
export async function listConnections(db: Db, refId: string, refType: string): Promise<ConnectionsResponse> {
  // Resolve the node UUID for this content item
  const nodeRow = await db.query<{ id: string }>(
    `SELECT id FROM nodes WHERE ref_id = $1 AND ref_type = $2`,
    [refId, refType],
  );
  if (nodeRow.rows.length === 0) return {};
  const nodeId = nodeRow.rows[0]!.id;

  // Fetch all edges where this node is source or target
  const edges = await db.query<{
    edge_id: string; edge_type: string; confidence: string; metadata: Record<string, unknown> | string | null;
    connected_id: string; connected_ref_id: string; connected_ref_type: string;
    connected_title: string; connected_url: string | null; created_at: string;
  }>(
    connectionEdgesSql,
    [nodeId],
  );

  // Group by edge_type
  const grouped: ConnectionsResponse = {};
  for (const row of edges.rows) {
    const group = grouped[row.edge_type] ?? [];
    group.push({
      edgeId: row.edge_id,
      edgeType: row.edge_type,
      confidence: parseFloat(row.confidence),
      metadata: row.metadata ? (typeof row.metadata === 'string' ? (JSON.parse(row.metadata) as Record<string, unknown>) : row.metadata) : null,
      connectedNode: {
        id: row.connected_id,
        refId: row.connected_ref_id,
        refType: row.connected_ref_type,
        title: row.connected_title,
        url: row.connected_url,
      },
      createdAt: row.created_at,
    });
    grouped[row.edge_type] = group;
  }
  return grouped;
}

type NodeRow = { id: string; ref_id: string; ref_type: string; title: string; tags: string[] };

function toNodeRef(r: NodeRow): GraphNodeRef {
  return { id: r.id, refId: r.ref_id, refType: r.ref_type, title: r.title, tags: r.tags };
}

export async function findNodeByRef(db: Db, refId: string, refType: string): Promise<GraphNodeRef | null> {
  const result = await db.query<NodeRow>(
    `SELECT id, ref_id, ref_type, title, tags FROM nodes WHERE ref_id = $1 AND ref_type = $2`,
    [refId, refType],
  );
  if (result.rows.length === 0) return null;
  return toNodeRef(result.rows[0]!);
}

export async function findNodeById(db: Db, id: string): Promise<GraphNodeRef | null> {
  const result = await db.query<NodeRow>(
    `SELECT id, ref_id, ref_type, title, tags FROM nodes WHERE id = $1`,
    [id],
  );
  if (result.rows.length === 0) return null;
  return toNodeRef(result.rows[0]!);
}
