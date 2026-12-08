import { Link, useLocation, useNavigate } from 'react-router-dom';
import { getAssetDisplayName } from '../../utils/assetDisplayName';

// In selection mode, onSelect replaces opening the asset and label names the selection action.
export default function AssetResultLink({ asset, className, children, onSelect, label, ...interaction }) {
  const location = useLocation();
  const navigate = useNavigate();
  const name = getAssetDisplayName(asset);
  // A document content hit opens the PDF at the first matching page.
  const hitPage = asset.documentMatches?.pages?.[0]?.pageNumber;
  const to = `/assets/${asset.id}${hitPage ? `?pdfPage=${hitPage}` : ''}`;
  const from = location.pathname + location.search;
  return <Link {...interaction} to={to} state={{ from }} data-asset-result={asset.id} className={className} aria-label={label || `Open ${name}`}
    onClick={event => {
      if (onSelect) { event.preventDefault(); onSelect(event); return; }
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      navigate(to, { state: { from, scrollY: window.scrollY } });
    }}>{children}</Link>;
}
