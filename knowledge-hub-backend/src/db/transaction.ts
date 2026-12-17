import type { Pool, PoolClient } from 'pg';

export class RollbackError extends AggregateError {}

/** For a session lock spanning several transactions. The owner must discard the client on RollbackError. */
export async function transactionOnClient<T>(client: PoolClient, action: (client: PoolClient) => Promise<T>): Promise<T> {
  let result: T;
  let command: string;
  try {
    await client.query('BEGIN');
    result = await action(client);
    command = (await client.query('COMMIT')).command;
  } catch (error) {
    try { await client.query('ROLLBACK'); }
    catch (rollbackError) {
      throw new RollbackError([error, rollbackError], 'Transaction failed and rollback could not be confirmed.');
    }
    throw error;
  }
  // PostgreSQL can end an aborted transaction with a ROLLBACK tag instead of throwing.
  if (command === 'ROLLBACK') throw new Error('The database rolled back the transaction instead of committing it.');
  return result;
}

/** Run once on a single connection. Domain operations acquire their own locks inside the callback. */
export async function transaction<T>(db: Pool, action: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  let discard = false;
  try {
    return await transactionOnClient(client, action);
  } catch (error) {
    discard = error instanceof RollbackError;
    throw error;
  } finally {
    client.release(discard);
  }
}

export interface PendingWrite {
  client: PoolClient;
  afterCommit: Array<() => void>;
}

/** Run in-process notifications only after a confirmed commit and connection release. */
export async function transactionWithEffects<T>(db: Pool, action: (pending: PendingWrite) => Promise<T>): Promise<T> {
  const afterCommit: PendingWrite['afterCommit'] = [];
  const result = await transaction(db, client => action({ client, afterCommit }));
  for (const notify of afterCommit) notify();
  return result;
}
