import { useCallback, useTransition, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { SiteNavigationContext, type SiteNavigate } from '../contexts/SiteNavigationContext';
import PageNavigationProgress from './PageNavigationProgress';

export default function SiteNavigationProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const [pending, startTransition] = useTransition();
  const navigateTo: SiteNavigate = useCallback((to, options) => {
    startTransition(() => navigate(to, options));
  }, [navigate, startTransition]);

  return <SiteNavigationContext.Provider value={navigateTo}>
    {children}
    {pending && <PageNavigationProgress />}
  </SiteNavigationContext.Provider>;
}
