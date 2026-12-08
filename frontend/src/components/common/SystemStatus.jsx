import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, LoaderCircle, RefreshCw, WifiOff } from 'lucide-react';
import { healthService } from '../../services/healthService';

const states = {
  checking: { label: 'Checking services', icon: LoaderCircle, iconClass: 'animate-spin text-zinc-400', dotClass: 'bg-zinc-600' },
  ok: { label: 'Services operational', icon: CheckCircle2, iconClass: 'text-emerald-400', dotClass: 'bg-aether-success shadow-[0_0_8px_rgba(16,185,129,.5)]' },
  degraded: { label: 'Services degraded', icon: AlertCircle, iconClass: 'text-amber-300', dotClass: 'bg-amber-400' },
  offline: { label: 'Backend unavailable', icon: WifiOff, iconClass: 'text-red-300', dotClass: 'bg-red-400' },
  aiOffline: { label: 'AI results delayed', icon: AlertCircle, iconClass: 'text-amber-300', dotClass: 'bg-amber-400', hint: 'The AI worker is not responding. Uploads are saved, and AI results will appear once it is back.' },
  aiStarting: { label: 'AI starting up', icon: AlertCircle, iconClass: 'text-amber-300', dotClass: 'bg-amber-400', hint: 'The AI worker is loading its models. AI results will begin shortly.' },
};

// Core services decide whether the system is up; an AI worker that is down or still loading only delays AI results.
export function statusFor(health) {
  if (health?.status !== 'ok') return 'degraded';
  if (health.ai?.worker === 'offline') return 'aiOffline';
  if (health.ai?.worker === 'starting') return 'aiStarting';
  return 'ok';
}

export default function SystemStatus() {
  const [status, setStatus] = useState({ state: 'checking', health: null });

  const check = useCallback(async () => {
    setStatus((current) => ({ ...current, state: 'checking' }));
    try {
      const health = await healthService.check();
      setStatus({ state: statusFor(health), health });
    } catch {
      setStatus({ state: 'offline', health: null });
    }
  }, []);

  useEffect(() => {
    check();
    const interval = window.setInterval(check, 60000);
    return () => window.clearInterval(interval);
  }, [check]);

  const current = states[status.state];
  const Icon = current.icon;
  const services = status.health?.services ? Object.entries(status.health.services).map(([name, value]) => `${name}: ${value.status}`) : [];
  if (status.health?.ai?.worker) services.push(`ai worker: ${status.health.ai.worker}`);
  const details = [services.length ? services.join(' · ') : current.label, current.hint].filter(Boolean).join(' — ');

  return (
    <div className="rounded border border-white/[0.06] bg-black/15 p-3" aria-live="polite" title={details}>
      <div className="flex items-center gap-2.5">
        <span className={`h-2 w-2 shrink-0 rounded-full ${current.dotClass}`} />
        <div className="min-w-0 flex-1"><p className="truncate text-xs text-zinc-400">{current.label}</p><p className="mt-0.5 truncate font-mono text-xs uppercase text-zinc-400">{status.health?.timestamp ? `Checked ${new Date(status.health.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'API health'}</p></div>
        <button className="tag-action" onClick={check} disabled={status.state === 'checking'} aria-label="Refresh service status">{status.state === 'checking' ? <Icon size={13} className={current.iconClass} /> : <RefreshCw size={13} />}</button>
      </div>
    </div>
  );
}
