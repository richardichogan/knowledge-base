import type { MockTracker } from 'node:test';
import { FoundryClient } from '../../src/ai/foundryClient.js';

// node:test's method overload otherwise infers the replacement independently of the client.
export function mockFoundry<K extends 'chatWithToolsStream' | 'chatWithTools' | 'chatBulk' | 'chat'>(
  tracker: MockTracker, method: K, implementation: FoundryClient[K], client = FoundryClient.prototype,
) {
  return tracker.method(client, method, implementation);
}
