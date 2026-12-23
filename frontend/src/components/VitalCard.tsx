import {Activity, Gauge, Heart, Thermometer, Wind} from 'lucide-react';

const icons = {hr: Heart, spo2: Activity, bp: Gauge, resp: Wind, temp: Thermometer};

interface VitalCardProps {
  label: string;
  value?: number | string | null;
  unit: string;
  normalRange: string;
  type: keyof typeof icons;
  isCritical?: boolean;
  isWarning?: boolean;
}

export function VitalCard({label, value, unit, normalRange, type, isCritical, isWarning}: VitalCardProps) {
  const Icon = icons[type];
  const tone = value == null ? null : isCritical ? 'Critical' : isWarning ? 'Warning' : null;
  const toneStyle = tone === 'Critical' ? 'bg-rose-50 text-rose-700' : 'bg-amber-50 text-amber-800';

  return <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-4">
    <div className="flex items-center gap-2 text-sm font-medium text-slate-700">
      <Icon size={16} className="shrink-0 text-sky-700" aria-hidden="true"/>
      {label}
    </div>
    <div className="mt-3 flex flex-wrap items-baseline gap-1.5">
      <span className="text-2xl font-semibold tabular-nums text-slate-900">{value ?? '—'}</span>
      {value != null && <span className="text-xs text-slate-600">{unit}</span>}
    </div>
    <p className="mt-2 text-xs text-slate-600">{value == null ? 'No reading' : 'Reference ' + normalRange}</p>
    {tone && <span className={'mt-2 inline-block rounded-md px-2 py-0.5 text-xs font-semibold ' + toneStyle}>{tone}</span>}
  </div>;
}
