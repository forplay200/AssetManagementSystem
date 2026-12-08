import { Info } from 'lucide-react';
import PageHeader from '../components/common/PageHeader';
import AuditFeed from '../components/audit/AuditFeed';

export default function WorkspaceAuditLogPage() {
  return <>
    <PageHeader eyebrow="Workspace" title="Audit log" description="Who changed what in this workspace, including assets that were later deleted." />
    <details className="-mt-3 mb-5 max-w-2xl text-sm text-zinc-400">
      <summary className="inline-flex min-h-8 cursor-pointer items-center gap-1.5 text-violet-300 hover:text-violet-200"><Info size={14} aria-hidden="true" />What’s recorded here?</summary>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        <li>Members joining or leaving, and changes to roles or account access.</li>
        <li>Uploads, new file versions, the recycle bin and permanent cleanup.</li>
        <li>Downloads, and edits or AI changes made to another member’s assets.</li>
        <li>Edits people make to their own assets, comments and editing sessions are kept in each asset’s <span className="text-zinc-200">Activity</span> instead.</li>
        <li>Entries cannot be edited or deleted from the app.</li>
      </ul>
    </details>
    <section className="panel p-5"><AuditFeed syncUrl /></section>
  </>;
}
