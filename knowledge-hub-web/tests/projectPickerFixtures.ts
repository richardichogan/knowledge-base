import type { Project } from '../src/services/api';

function project(id: string, name: string, groupName: string | null, lifecycleState: Project['lifecycleState'] = 'active'): Project {
  return {
    id, name, groupName, lifecycleState, colour: 'teal', icon: 'folder', category: 'personal',
    priority: 'medium', projectType: 'project', description: '', goal: '', role: '', ownership: '',
    startDate: null, targetEndDate: null, importance: 'normal', expectedOutputs: [], gitlabPaths: [],
    githubRepos: [], hasIcaDocumentCollection: false, icaDocumentCollectionName: '',
    icaDocumentCollectionId: '', links: [], createdAt: '', updatedAt: '',
  };
}

export const projectPickerProjects: Project[] = [
  project('fabrikam', 'Fabrikam', 'Northwind'),
  project('blog-site', 'Blog Site', 'Personal'),
  project('woodgrove', 'Woodgrove', 'Acme'),
  project('imagine', 'IMAGINE', 'Acme'),
  project('orion', 'ORION', 'Acme', 'archived'),
  project('vega', 'VEGA', 'Acme', 'completed'),
  project('stray', 'Stray', null),
  project('personal', 'General', 'Personal'),
];
