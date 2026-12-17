import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import { requireApiData } from './apiError';

export interface OwnerSummary { firstName: string; contentProjectId: string }

/** The owner's first name and default content workstream, from the backend's owner profile. */
export function useOwner(): OwnerSummary | undefined {
  return useQuery({ queryKey: ['owner'], queryFn: async () => requireApiData(await api.getOwner()), staleTime: 30 * 60_000 }).data;
}