import { useAuth } from '../../context/AuthContext';

function ViewerLabel() {
  const { user } = useAuth();
  return <span aria-hidden="true" className="pointer-events-none absolute bottom-2 right-2 z-10 max-w-[80%] truncate rounded bg-black/55 px-2 py-0.5 text-[11px] font-medium text-white/80">
    Aether Preview · {user?.username || 'viewer'}
  </span>;
}

// The viewer label shown over a protected preview that is not printed with the account name (small images, sprite sheets
// and animations). It is part of what the screen shows, so it appears in screenshots; a saved copy of the image may not
// carry it. It never takes clicks, so it never covers controls. The account is only looked up when a label is shown.
export default function PreviewMark({ mode }) {
  return mode === 'overlay' ? <ViewerLabel /> : null;
}
