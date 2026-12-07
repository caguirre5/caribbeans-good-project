import { useContext, useEffect } from 'react';
import { LoadingScreenContext } from '../contexts/LoadingScreenContext';
import PageNavigationProgress from './PageNavigationProgress';

export default function RoutePending() {
  const registerInitialLoad = useContext(LoadingScreenContext);
  useEffect(() => registerInitialLoad?.(), [registerInitialLoad]);
  return <div className="route-pending-placeholder"><PageNavigationProgress /></div>;
}
