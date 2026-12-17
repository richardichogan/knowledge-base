import { useEffect, useState } from 'react';
import { parsePresentationBrand, type PresentationBrand } from '../../../../athena-desktop/src/elgatoProtocol';
import { api } from '../../services/api';
import { requireApiData } from '../../services/apiError';

let pending: Promise<PresentationBrand | null> | null = null;

/**
 * The owner's brand pack for script visuals (closing mark, Imagine-theme lockups, footer line and pictures), loaded once
 * per page. Null when none is configured; a failed load is logged and retried on the next request.
 */
export function visualBrand(): Promise<PresentationBrand | null> {
  pending ??= api.getBrandPack()
    .then(response => parsePresentationBrand(requireApiData(response)) ?? null)
    .catch((error: unknown) => {
      console.warn('[Visuals] The brand pack could not be loaded, so slides draw without brand artwork:', error);
      pending = null;
      return null;
    });
  return pending;
}

export function useVisualBrand(): PresentationBrand | null {
  const [brand, setBrand] = useState<PresentationBrand | null>(null);
  useEffect(() => {
    let live = true;
    void visualBrand().then(value => { if (live) setBrand(value); });
    return () => { live = false; };
  }, []);
  return brand;
}