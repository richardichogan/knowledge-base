import { api } from '../src/services/api';
import { AUTH_ENABLED } from '../src/services/auth';
import type { ChatMessage } from '../src/types/ai';
import type { ApiResponse } from '../src/types/apiResponse';

const success = <T>(data: T): ApiResponse<T> => ({ success: true, data });

export function installChatFixture(sessionId: string, messages: ChatMessage[] = []): void {
  if (AUTH_ENABLED) throw new Error('Chat fixtures require the isolated fixture server');
  api.getSessionHistory = async id => {
    if (id !== sessionId) throw new Error('Unexpected chat session');
    return success({ sessionId, messages, projectId: null, skillId: null });
  };
  api.getProjects = async () => success([]);
  api.getProjectGroups = async () => success([]);
  api.skillCatalogue = async () => success({ skills: [] });
  api.listChatSessions = async () => success({ sessions: [] });
  api.getSessionTurn = async () => success(null);
  api.listModelChoices = async () => success([]);
  api.listAlternates = async () => success([]);
  api.listExclusions = async () => success([]);
  api.listSessionTasks = async () => success([]);
  api.listChatOutputs = async () => success([]);
  api.listChatScreens = async () => success([]);
  api.getChatDecisions = async () => success({ tracking: { enabled: false, explicit: null, personaDefault: false }, decisions: [] });
}

export function rejectUnexpectedCalls(): string[] {
  const calls: string[] = [];
  for (const name of Object.getOwnPropertyNames(Object.getPrototypeOf(api))) {
    if (name === 'constructor' || Object.hasOwn(api, name)) continue;
    Object.defineProperty(api, name, { value: async () => {
      calls.push(name);
      throw new Error(`Unmocked fixture call: ${name}`);
    } });
  }
  return calls;
}

export function fillChat(text: string): HTMLTextAreaElement {
  const input = document.querySelector<HTMLTextAreaElement>('#ai-chat-input');
  if (!input || input.disabled) throw new Error('Chat input is not ready');
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, text);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return input;
}
