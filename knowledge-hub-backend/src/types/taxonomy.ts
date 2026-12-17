export interface TaxonomyTag {
  id: string;
  name: string;
  slug: string;
  parentId: string | null;
  colour: string | null;
  role: 'filing' | 'concept';
  /** Set when this filing tag represents a project. */
  projectId: string | null;
  usageCount: number;
  children?: TaxonomyTag[];
}
