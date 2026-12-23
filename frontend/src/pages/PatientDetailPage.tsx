import {useAccount} from '../profiles';
import React, { useEffect, useState, useCallback } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { api, ReplayStatus } from '../api/client';
import { Patient, VitalReading, RiskPrediction, Alert, WebSocketEvent } from '../types';
import { VitalCard } from '../components/VitalCard';
import { useWebSocket } from '../hooks/useWebSocket';
import {readingTime, VitalTrends} from '../components/VitalTrends';
import {useVitalPreview} from '../hooks/useVitalPreview';
import {
  Play,
  Pause,
  Square,
  ShieldAlert,
  ArrowLeft,
  Clock,
  CheckCircle2,
  AlertTriangle,
  Bell,
  Check,
} from 'lucide-react';

function mergeReadings(current: VitalReading[], incoming: VitalReading[]) {
  const unique = new Map([...current, ...incoming].map(reading => [reading.id, reading]));
  return Array.from(unique.values())
    .sort((a, b) => readingTime(a.event_timestamp) - readingTime(b.event_timestamp)).slice(-60);
}

export const PatientDetailPage: React.FC = () => {
  const {role} = useAccount();
  const [searchParams, setSearchParams] = useSearchParams();
  const currentPatientId = searchParams.get('patient') || 'DEMO-001';

  const [patients, setPatients] = useState<Patient[]>([]);
  const [readings, setReadings] = useState<VitalReading[]>([]);
  const [latestRisk, setLatestRisk] = useState<RiskPrediction | null>(null);
  const [loading, setLoading] = useState(true);
  const [readingsError, setReadingsError] = useState(false);
  const [alertsError, setAlertsError] = useState(false);
  const [alertsLoading, setAlertsLoading] = useState(true);

  // Alerts column state
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [automaticEmail, setAutomaticEmail] = useState(true);
  const [emailStatus, setEmailStatus] = useState('');
  const [emailState, setEmailState] = useState<Partial<Record<string, 'sending' | 'sent' | 'failed'>>>({});

  // Replay & Streaming state
  const [replayStatus, setReplayStatus] = useState<ReplayStatus | null>(null);
  const [streamSpeed, setStreamSpeed] = useState<number>(1.0);
  const streamSource = 'synthetic_sim';
  const sharedDemo = role === 'admin' && currentPatientId.startsWith('DEMO-');
  const replayForPatient = replayStatus?.patient_id === currentPatientId ? replayStatus : null;
  const [preview, setPreview] = useState(false);
  const previewReadings = useVitalPreview(currentPatientId, preview, 1000);
  const displayedReadings = preview ? previewReadings : readings;

  // Load patients list for selector
  useEffect(() => {
    api.getPatients().then(setPatients).catch(console.error);
  }, []);

  const loadAlerts = useCallback(async () => {
    try {
      setAlerts(await api.getAlerts(currentPatientId, 100));
      setAlertsError(false);
    } catch {
      setAlertsError(true);
    } finally {
      setAlertsLoading(false);
    }
  }, [currentPatientId]);

  useEffect(() => { void loadAlerts(); }, [loadAlerts]);

  useEffect(() => {
    if (role !== 'patient') api.getDeliveryMode().then((mode) => setAutomaticEmail(mode.automatic_email)).catch(console.error);
  }, []);

  const handleLiveEvent = useCallback((event: WebSocketEvent) => {
    const pid = currentPatientId;

    // Reading updates
    if (event.type === 'reading_update' && event.patient_id === pid) {
      const newReading: VitalReading = {
        id: event.data.id,
        patient_id: event.patient_id,
        source: event.data.source || 'stream',
        event_timestamp: event.data.event_timestamp,
        ingested_at: event.data.event_timestamp,
        heart_rate: event.data.heart_rate,
        spo2: event.data.spo2,
        systolic_bp: event.data.systolic_bp,
        diastolic_bp: event.data.diastolic_bp,
        respiratory_rate: event.data.respiratory_rate,
        temperature: event.data.temperature,
        quality_flags: event.data.quality_flags,
      };

      setReadings(previous => mergeReadings(previous, [newReading]));
      setReadingsError(false);
      api.getLatestRisk(pid).then(setLatestRisk).catch(() => {});
    }

    if (event.type === 'alert_triggered') void loadAlerts();
  }, [currentPatientId, loadAlerts]);

  const {isConnected} = useWebSocket(currentPatientId, handleLiveEvent);

  useEffect(() => {
    let mounted = true;
    let fetching = false;
    async function refresh() {
      if (fetching) return;
      fetching = true;
      const [snapshot, risk] = await Promise.allSettled([
        api.getReadings(currentPatientId, 60),
        api.getLatestRisk(currentPatientId),
      ]);
      fetching = false;
      if (!mounted) return;
      setReadingsError(snapshot.status === 'rejected');
      if (snapshot.status === 'fulfilled') setReadings(previous => mergeReadings(previous, snapshot.value));
      if (risk.status === 'fulfilled') setLatestRisk(risk.value);
      setLoading(false);
    }

    void refresh();
    const timer = isConnected ? undefined : window.setInterval(refresh, 5000);
    return () => {
      mounted = false;
      clearInterval(timer);
    };
  }, [currentPatientId, isConnected]);

  // Poll replay status and auto-start streaming for active patient
  useEffect(() => {
    if (!sharedDemo) return;
    let isMounted = true;

    const checkAndAutoStart = async () => {
      try {
        const status = await api.getReplayStatus();
        if (!isMounted) return;
        setReplayStatus(status);

        if (!status.is_running || status.patient_id !== currentPatientId) {
          const started = await api.startReplay(currentPatientId, streamSpeed, streamSource, true);
          if (isMounted) setReplayStatus(started);
        }
      } catch (err) {
        console.error('Error auto-starting dataset stream:', err);
      }
    };

    checkAndAutoStart();

    const interval = setInterval(async () => {
      try {
        const s = await api.getReplayStatus();
        if (isMounted) setReplayStatus(s);
      } catch (e) {}
    }, 4000);

    return () => {
      isMounted = false;
      clearInterval(interval);
    };
  }, [currentPatientId, sharedDemo, streamSource]);

  // Replay control handlers
  const handleStart = async () => {
    try {
      const s = await api.startReplay(currentPatientId, streamSpeed, streamSource, true);
      setReplayStatus(s);
    } catch (err) {
      console.error(err);
    }
  };

  const handlePause = async () => {
    try {
      const s = await api.pauseReplay();
      setReplayStatus(s);
    } catch (err) {
      console.error(err);
    }
  };

  const handleResume = async () => {
    try {
      const s = await api.resumeReplay();
      setReplayStatus(s);
    } catch (err) {
      console.error(err);
    }
  };

  const handleStop = async () => {
    try {
      const s = await api.stopReplay();
      setReplayStatus(s);
    } catch (err) {
      console.error(err);
    }
  };

  const handleSpeedChange = async (newSpeed: number) => {
    setStreamSpeed(newSpeed);
    if (replayForPatient?.is_running && !replayForPatient.is_paused) {
      try {
        const s = await api.startReplay(currentPatientId, newSpeed, streamSource, true);
        setReplayStatus(s);
      } catch (err) {
        console.error(err);
      }
    }
  };

  // Acknowledge alert handler
  const handleAcknowledgeAlert = async (alertId: string) => {
    try {
      await api.acknowledgeAlert(alertId);
      setAlerts((prev) =>
        prev.map((a) => (a.id === alertId ? { ...a, status: 'acknowledged' } : a))
      );
    } catch (err) {
      setEmailStatus('Could not acknowledge the alert.');
    }
  };

  async function sendAlertEmail(alertId: string) {
    setEmailState(state => ({...state, [alertId]: 'sending'}));
    setEmailStatus('');
    try {
      const {results} = await api.sendAlertEmail(alertId);
      const sentCount = results.filter(result => result.status === 'delivered').length;
      setEmailState(state => ({...state, [alertId]: sentCount > 0 ? 'sent' : 'failed'}));
      if (sentCount === 0) setEmailStatus('Email delivery failed. Try again.');
      else if (sentCount < results.length) {
        setEmailStatus(`SMTP accepted the email for ${sentCount} of ${results.length} recipients.`);
      }
    } catch {
      setEmailState(state => ({...state, [alertId]: 'failed'}));
      setEmailStatus('Could not send the alert email. Try again.');
    }
  }

  const latest = displayedReadings[displayedReadings.length - 1];
  const latestActual = readings[readings.length - 1];

  // Determine current active patient details
  const activePatient = patients.find((p) => p.display_id === currentPatientId);

  const displayAlerts = alerts.filter(alert => alert.status === 'active');

  return (
    <section className="overview space-y-5">
      <header className="space-y-3">
        {role !== 'patient' && <Link to="/monitor" className="inline-flex items-center gap-2 text-sm font-medium text-sky-700"><ArrowLeft size={15}/> All patients</Link>}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="break-words text-2xl font-semibold text-slate-900">{activePatient?.display_name || currentPatientId}</h1>
              {!preview && latestRisk && <span className={'risk-label ' + (latestRisk.model_tier === 'Insufficient_Data'
                ? 'unknown' : latestRisk.final_tier.toLowerCase())}>
                {latestRisk.model_tier === 'Insufficient_Data' ? 'Insufficient data' : latestRisk.final_tier}
              </span>}
            </div>
            <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-600">
              {activePatient?.display_name && <span className="break-all">{currentPatientId}</span>}
              <span>{isConnected ? 'Live connection ready' : 'Checking for new readings every 5 seconds'}</span>
              <span className="inline-flex items-center gap-1.5"><Clock size={14}/>
                {latestActual ? 'Last recorded reading ' + new Date(readingTime(latestActual.event_timestamp)).toLocaleString([], {month:'short', day:'numeric', hour:'numeric', minute:'2-digit'}) : 'No readings yet'}
              </span>
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            {patients.length > 1 && <label className="grid gap-1 text-xs font-medium text-slate-600">
              Patient
              <select value={currentPatientId} onChange={e => setSearchParams({patient: e.target.value})}
                className="min-h-9 max-w-[240px] rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-800">
                {patients.map(patient => <option key={patient.id} value={patient.display_id}>{patient.display_name || patient.display_id}</option>)}
              </select>
            </label>}
            <Link to={'/risk?patient=' + encodeURIComponent(currentPatientId)} className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700">
              <ShieldAlert size={15}/> Risk details
            </Link>
          </div>
        </div>
      </header>

      {!sharedDemo && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <p className="text-sm text-slate-700">
          {preview ? 'Simulation preview is running. These values are not saved or used for alerts.'
            : 'Preview live charts with simulated readings when there is no connected monitor.'}
        </p>
        <button type="button" className="primary-control" onClick={() => setPreview(value => !value)} aria-pressed={preview}>
          {preview ? 'Stop simulation' : 'Start live simulation'}
        </button>
      </div>}

      <section aria-labelledby="latest-vitals" className="space-y-3">
        <h2 id="latest-vitals" className="font-semibold text-slate-900">{preview ? 'Simulated vitals' : 'Latest vitals'}</h2>
        {!preview && readingsError && <p role="alert" className="text-sm text-amber-800">Could not load recent readings.</p>}
        {!preview && loading && !latest && <p role="status" className="text-sm text-slate-600">Loading readings...</p>}
        {/* Vital Metric Cards Grid */}
        {!preview && latestActual?.source === 'synthetic' && <p className="text-sm text-amber-800">Latest values are from a synthetic replay.</p>}
        {!preview && latestActual?.source === 'physionet_2012' && <p className="text-sm text-slate-600">Latest values are from a PhysioNet replay.</p>}
        <div className="grid grid-cols-1 min-[380px]:grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <VitalCard
            label="Heart Rate"
            value={latest?.heart_rate}
            unit="bpm"
            normalRange="60 - 100"
            type="hr"
            isCritical={latest?.heart_rate ? latest.heart_rate > 150 || latest.heart_rate < 40 : false}
            isWarning={
              latest?.heart_rate
                ? (latest.heart_rate > 100 && latest.heart_rate <= 150) || (latest.heart_rate >= 40 && latest.heart_rate < 60)
                : false
            }
          />
          <VitalCard
            label="Oxygen (SpO2)"
            value={latest?.spo2}
            unit="%"
            normalRange="95 - 100"
            type="spo2"
            isCritical={latest?.spo2 ? latest.spo2 < 85 : false}
            isWarning={latest?.spo2 ? latest.spo2 >= 85 && latest.spo2 < 93 : false}
          />
          <VitalCard
            label="Blood Pressure"
            value={
              latest?.systolic_bp && latest?.diastolic_bp
                ? `${Math.round(latest.systolic_bp)}/${Math.round(latest.diastolic_bp)}`
                : null
            }
            unit="mmHg"
            normalRange="90/60 - 120/80"
            type="bp"
            isCritical={latest?.systolic_bp ? latest.systolic_bp < 75 || latest.systolic_bp > 210 : false}
            isWarning={
              latest?.systolic_bp
                ? (latest.systolic_bp >= 75 && latest.systolic_bp < 90) ||
                  (latest.systolic_bp > 140 && latest.systolic_bp <= 210)
                : false
            }
          />
          <VitalCard
            label="Respiratory Rate"
            value={latest?.respiratory_rate}
            unit="/min"
            normalRange="12 - 20"
            type="resp"
            isCritical={latest?.respiratory_rate ? latest.respiratory_rate > 35 || latest.respiratory_rate < 8 : false}
            isWarning={
              latest?.respiratory_rate
                ? (latest.respiratory_rate > 20 && latest.respiratory_rate <= 35) ||
                  (latest.respiratory_rate >= 8 && latest.respiratory_rate < 12)
                : false
            }
          />
          <VitalCard
            label="Temperature"
            value={latest?.temperature}
            unit="°C"
            normalRange="36.5 - 37.5"
            type="temp"
            isCritical={latest?.temperature ? latest.temperature > 40.5 || latest.temperature < 34.0 : false}
            isWarning={
              latest?.temperature
                ? (latest.temperature > 37.8 && latest.temperature <= 40.5) ||
                  (latest.temperature >= 34.0 && latest.temperature < 36.0)
                : false
            }
          />
        </div>


      </section>
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
        <h2 className="order-2 font-semibold text-slate-900 xl:order-none xl:col-start-1 xl:row-start-1">
          {preview ? 'Simulated vital trends' : 'Vital trends'}
        </h2>
        <div className="order-3 min-w-0 space-y-4 xl:order-none xl:col-start-1 xl:row-start-2">
          <VitalTrends readings={displayedReadings}
            emptyMessage={!preview && loading ? 'Loading readings...' : !preview && readingsError ? 'Readings unavailable.' : 'No readings for this vital.'}/>
        {/* Reading History Table */}
        <details className="rounded-xl border border-slate-200 bg-white p-4">
          <summary className="cursor-pointer text-sm font-semibold text-slate-900">Reading history <span className="ml-2 font-normal text-slate-600">({readings.length})</span></summary>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50/80 text-slate-500 font-semibold border-b border-slate-200">
                <tr>
                  <th className="py-3 px-4">Timestamp</th>
                  <th className="py-3 px-4">HR (bpm)</th>
                  <th className="py-3 px-4">SpO2 (%)</th>
                  <th className="py-3 px-4">BP (Sys/Dia)</th>
                  <th className="py-3 px-4">Resp (/min)</th>
                  <th className="py-3 px-4">Temp (°C)</th>
                  <th className="py-3 px-4">Source Dataset</th>
                  <th className="py-3 px-4">Quality Signal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono text-slate-700">
                {readings
                  .slice(-15)
                  .reverse()
                  .map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50/70 transition">
                      <td className="py-3 px-4 text-slate-500">
                        {new Date(r.event_timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                      </td>
                      <td
                        className={`py-3 px-4 ${
                          r.heart_rate && (r.heart_rate > 140 || r.heart_rate < 50)
                            ? 'text-rose-600 font-bold'
                            : 'text-slate-900'
                        }`}
                      >
                        {r.heart_rate ?? '--'}
                      </td>
                      <td
                        className={`py-3 px-4 ${
                          r.spo2 && r.spo2 < 90 ? 'text-rose-600 font-bold' : 'text-slate-900'
                        }`}
                      >
                        {r.spo2 ?? '--'}%
                      </td>
                      <td className="py-3 px-4 text-slate-900 font-medium">
                        {r.systolic_bp && r.diastolic_bp ? `${r.systolic_bp}/${r.diastolic_bp}` : '--'}
                      </td>
                      <td className="py-3 px-4 text-slate-700">{r.respiratory_rate ?? '--'}</td>
                      <td className="py-3 px-4 text-slate-700">{r.temperature ?? '--'}</td>
                      <td className="py-3 px-4 font-sans">
                        {r.source === 'physionet_2012' ? (
                          <span className="px-2.5 py-0.5 rounded-full text-[10px] bg-sky-50 text-sky-700 border border-sky-200/80 font-mono font-medium">
                            physionet_2012
                          </span>
                        ) : r.source?.includes('synthetic') ? (
                          <span className="px-2.5 py-0.5 rounded-full text-[10px] bg-purple-50 text-purple-700 border border-purple-200/80 font-mono font-medium">
                            synthetic
                          </span>
                        ) : (
                          <span className="text-slate-500 text-[11px] font-sans">{r.source}</span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        {r.quality_flags ? (
                          <span className="text-amber-700 text-[10px] px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-200 font-sans font-medium">
                            Flagged
                          </span>
                        ) : (
                          <span className="text-emerald-700 text-[10px] px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 font-sans font-medium inline-flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3 text-emerald-500" /> Clean
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </details>
          {sharedDemo && <details className="rounded-xl border border-slate-200 bg-white p-4">
            <summary className="cursor-pointer text-sm font-semibold text-slate-900">Demo replay controls</summary>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-slate-600">
                {replayForPatient?.is_running
                  ? (replayForPatient.is_paused ? 'Paused for ' : 'Playing for ') + replayForPatient.patient_id
                  : 'Replay stopped'}
              </p>
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <label className="flex items-center gap-2 text-slate-600">
                  Interval
                  <select value={streamSpeed} onChange={event => void handleSpeedChange(Number(event.target.value))}
                    className="min-h-9 rounded-lg border border-slate-200 bg-white px-2 text-slate-800">
                    <option value={0.5}>0.5 s</option>
                    <option value={1}>1 s</option>
                    <option value={2}>2 s</option>
                  </select>
                </label>
                {replayForPatient?.is_running ? <>
                  <button type="button" className="primary-control" onClick={replayForPatient.is_paused ? handleResume : handlePause}>
                    {replayForPatient.is_paused ? <Play size={14}/> : <Pause size={14}/>}
                    {replayForPatient.is_paused ? 'Resume' : 'Pause'}
                  </button>
                  <button type="button" className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-slate-200 px-3 text-slate-700" onClick={handleStop}>
                    <Square size={14}/> Stop
                  </button>
                </> : <button type="button" className="primary-control" onClick={handleStart}>
                  <Play size={14}/> Start replay
                </button>}
              </div>
            </div>
          </details>}
        </div>
        <aside className="order-1 rounded-xl border border-slate-200 bg-white xl:order-none xl:col-start-2 xl:row-start-2">
          <div className="flex items-center justify-between gap-3 border-b border-slate-200 p-4">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900"><Bell size={16}/> {preview ? 'Recorded patient alerts' : 'Patient alerts'}</h2>
            <Link to="/alerts" className="text-sm text-sky-700">View alerts</Link>
          </div>
          {emailStatus && <p role="status" className="px-4 pt-3 text-xs text-slate-700">{emailStatus}</p>}
          {alertsError ? <p role="alert" className="p-4 text-sm text-slate-600">Could not load patient alerts.</p>
            : !displayAlerts.length ? <p className="p-4 text-sm text-slate-600">{alertsLoading ? 'Loading patient alerts...' : 'No active alerts.'}</p>
            : <ul className="max-h-[450px] divide-y divide-slate-200 overflow-y-auto">
              {displayAlerts.map(alert => <li key={alert.id} className="space-y-2 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className={'risk-label capitalize ' + alert.severity}>{alert.severity}</span>
                  <time dateTime={alert.created_at} className="text-xs text-slate-600">{new Date(alert.created_at).toLocaleString([], {month:'short', day:'numeric', hour:'numeric', minute:'2-digit'})}</time>
                </div>
                <p className="text-sm leading-relaxed text-slate-800">{alert.message}</p>
                {role !== 'patient' && <div className="flex flex-wrap gap-3 text-xs font-medium">
                  {alert.severity === 'critical' && (!automaticEmail || emailState[alert.id] === 'sent') &&
                    <button type="button" onClick={() => void sendAlertEmail(alert.id)}
                      disabled={emailState[alert.id] === 'sending' || emailState[alert.id] === 'sent'}
                      aria-live="polite"
                      className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-slate-200 px-2 text-sky-700 disabled:cursor-default disabled:text-slate-600">
                      {emailState[alert.id] === 'sent' ? <><Check size={14}/> Email sent</>
                        : emailState[alert.id] === 'sending' ? 'Sending...' : 'Send email'}
                    </button>}
                  <button type="button" onClick={() => void handleAcknowledgeAlert(alert.id)}
                    disabled={emailState[alert.id] === 'sending'}
                    className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-slate-200 px-2 text-slate-700">
                    <Check size={14}/> Acknowledge
                  </button>
                </div>}
              </li>)}
            </ul>}
        </aside>
      </div>
    </section>
  );
};
