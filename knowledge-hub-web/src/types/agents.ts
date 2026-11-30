import type { AthenaMemory } from './ai';

export interface AgentProfile {
  id: string;
  name: string;
  title: string;
  capabilities: string[];
  specialists: Array<{ id: string; name: string; description: string; subjectType: string }>;
  instructions: AthenaMemory[];
  scheduledPrompts: Array<{ id: string; name: string; prompt: string; revision: number; enabled: boolean }>;
  operationalPrompts: Array<{ id: string; name: string; defaultGuidance: string; instructions: AthenaMemory[] }>;
}

export interface AgentProfilesResponse {
  agents: AgentProfile[];
  note: string;
}
