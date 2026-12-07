import { createContext, useContext } from 'react';
import type { NavigateOptions, To } from 'react-router-dom';

export type SiteNavigate = (to: To, options?: NavigateOptions) => void;
export const SiteNavigationContext = createContext<SiteNavigate | null>(null);

export function useSiteNavigate() {
  const navigate = useContext(SiteNavigationContext);
  if (!navigate) throw new Error('useSiteNavigate must be used inside SiteNavigationProvider');
  return navigate;
}
