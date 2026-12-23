import {CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis} from 'recharts';
import type {VitalReading} from '../types';

const vitals = [
  {key: 'heart_rate', label: 'Heart rate', unit: 'bpm', color: '#db3160'},
  {key: 'spo2', label: 'Oxygen saturation', unit: '%', color: '#0284c7'},
  {key: 'systolic_bp', label: 'Systolic blood pressure', unit: 'mmHg', color: '#6366f1'},
  {key: 'diastolic_bp', label: 'Diastolic blood pressure', unit: 'mmHg', color: '#7c3aed'},
  {key: 'respiratory_rate', label: 'Respiratory rate', unit: '/min', color: '#0d9488'},
  {key: 'temperature', label: 'Temperature', unit: '\u00b0C', color: '#c2780c'},
] as const;

const tickTime = new Intl.DateTimeFormat(undefined, {hour: 'numeric', minute: '2-digit', second: '2-digit'});
const tooltipTime = new Intl.DateTimeFormat(undefined, {dateStyle: 'medium', timeStyle: 'medium'});

export function readingTime(timestamp: string) {
  // SQLite can return a UTC timestamp without an offset.
  return Date.parse(/Z$|[+-]\d{2}:?\d{2}$/i.test(timestamp) ? timestamp : timestamp + 'Z');
}

export function VitalTrends({readings, emptyMessage}: {readings: VitalReading[]; emptyMessage: string}) {
  return <div className="grid min-w-0 gap-4 sm:grid-cols-2 min-[1600px]:grid-cols-3">
    {vitals.map(({key, label, unit, color}) => {
      const data = readings.map(reading => ({time: readingTime(reading.event_timestamp), value: reading[key] ?? null}))
        .filter(point => Number.isFinite(point.time));
      const hasValues = data.some(point => point.value !== null);
      const times = data.map(point => point.time);
      const first = times[0] ?? 0;
      const last = times[times.length - 1] ?? first;
      return <figure key={key} className="min-w-0 rounded-xl border border-slate-200 bg-white px-3 py-4 sm:px-4">
        <figcaption className="mb-3 flex items-start justify-between gap-2">
          <span className="text-sm font-semibold text-slate-900">{label}</span>
          <span className="text-xs text-slate-600">{unit}</span>
        </figcaption>
        {hasValues ? <ResponsiveContainer width="100%" height={174}>
          <LineChart data={data} margin={{left: 0, right: 14, top: 8, bottom: 4}}>
            <CartesianGrid vertical={false} stroke="#94a3b8" strokeOpacity={0.24}/>
            <XAxis dataKey="time" type="number" scale="time" domain={first === last ? [first - 1000, last + 1000] : [first, last]}
              tickFormatter={time => tickTime.format(time)} minTickGap={35} tick={{fontSize: 10, fill: '#64748b'}} tickLine={false}/>
            <YAxis width={39} domain={['auto', 'auto']} tickCount={4} tick={{fontSize: 10, fill: '#64748b'}}
              tickFormatter={value => Number(value.toFixed(1)).toString()} tickLine={false} axisLine={false}/>
            <Tooltip labelFormatter={time => tooltipTime.format(Number(time))}
              formatter={value => [`${value} ${unit}`, label]}/>
            <Line dataKey="value" type="linear" stroke={color} strokeWidth={2} dot={{r: data.length > 20 ? 0 : 2}}
              activeDot={{r: 4}} isAnimationActive={false} connectNulls={false}/>
          </LineChart>
        </ResponsiveContainer> : <p className="grid min-h-24 place-items-center text-center text-sm text-slate-600">{emptyMessage}</p>}
      </figure>;
    })}
  </div>;
}
