import {useEffect, useState} from 'react';
import type {VitalReading} from '../types';

function sample(patientId: string, step: number): VitalReading {
  const timestamp = new Date().toISOString();
  const variation = (base: number, amplitude: number, phase: number) =>
    Number((base + amplitude * Math.sin(step / 4 + phase)).toFixed(1));
  return {
    id: 'preview-' + step,
    patient_id: patientId,
    source: 'simulation_preview',
    event_timestamp: timestamp,
    ingested_at: timestamp,
    heart_rate: variation(75, 4, 0),
    spo2: variation(98, 0.7, 1),
    systolic_bp: variation(118, 5, 0.4),
    diastolic_bp: variation(77, 3, 0.7),
    respiratory_rate: variation(16, 1.2, 1.5),
    temperature: variation(36.8, 0.2, 2),
  };
}

export function useVitalPreview(patientId: string, enabled: boolean, intervalMs: number) {
  const [samples, setSamples] = useState<VitalReading[]>([]);
  useEffect(() => {
    setSamples([]);
    if (!enabled) return;
    let step = 0;
    const tick = () => {
      const reading = sample(patientId, step++);
      setSamples(previous => [...previous.slice(-59), reading]);
    };
    tick();
    const timer = window.setInterval(tick, intervalMs);
    return () => clearInterval(timer);
  }, [enabled, patientId, intervalMs]);
  return samples;
}
