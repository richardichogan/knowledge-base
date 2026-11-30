export interface SkillContract {
  template: string;
  buildInstruction: string;
  headings: string[];
  tableRows: string[];
}

export interface SkillConfig {
  name: string;
  description: string;
  instructions: string;
  persona: string | null;
  personaDefault: boolean;
  automatic: boolean;
  contract?: SkillContract;
}

export interface Skill {
  id: string;
  memoryId: string;
  revision: number;
  status: 'active' | 'paused' | 'suggested' | 'dismissed';
  config: SkillConfig;
}
