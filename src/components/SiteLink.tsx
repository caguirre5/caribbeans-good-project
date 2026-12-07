import { Link, type LinkProps } from 'react-router-dom';
import { useSiteNavigate } from '../contexts/SiteNavigationContext';

export default function SiteLink({ to, onClick, target, replace, state, relative, preventScrollReset, reloadDocument, ...props }: LinkProps) {
  const navigate = useSiteNavigate();
  return <Link {...props} to={to} target={target} replace={replace} state={state}
    relative={relative} preventScrollReset={preventScrollReset} reloadDocument={reloadDocument}
    onClick={event => {
      onClick?.(event);
      const external = typeof to === 'string' && /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(to);
      if (event.defaultPrevented || reloadDocument || external || event.button !== 0 ||
        event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || (target && target !== '_self')) return;
      event.preventDefault();
      navigate(to, { replace, state, relative, preventScrollReset });
    }} />;
}
