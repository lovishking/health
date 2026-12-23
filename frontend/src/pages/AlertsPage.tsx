import {useCallback, useEffect, useRef, useState} from 'react';
import {Bell, Check, ChevronDown, Mail, RefreshCw} from 'lucide-react';
import {api} from '../api/client';
import {useAccount} from '../profiles';
import {useWebSocket} from '../hooks/useWebSocket';
import type {Alert, Patient, WebSocketEvent} from '../types';

const button = 'inline-flex min-h-9 items-center justify-center gap-2 rounded-lg border border-slate-200 px-3 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50';
const field = 'min-h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-800';
const severityStyle = {
  critical: 'bg-rose-50 text-rose-700',
  warning: 'bg-amber-50 text-amber-800',
  info: 'bg-slate-100 text-slate-700',
};
const alertDate = new Intl.DateTimeFormat(undefined, {dateStyle: 'medium', timeStyle: 'short'});
type View = 'active' | 'history' | 'all';
type DeliveryMode = boolean | null;

export function AlertsPage() {
  const {role} = useAccount();
  const clinician = role !== 'patient';
  const [patients, setPatients] = useState<Patient[]>([]);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [view, setView] = useState<View>('active');
  const [patientId, setPatientId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionNotice, setActionNotice] = useState('');
  const [workingAlert, setWorkingAlert] = useState('');
  const [automaticEmail, setAutomaticEmail] = useState<DeliveryMode>(null);
  const requestId = useRef(0);

  const refresh = useCallback(async (foreground = true) => {
    const currentRequest = ++requestId.current;
    if (foreground) setLoading(true);
    try {
      const records = await api.getPatients();
      const groups = await Promise.all(records.map(record => api.getAlerts(record.display_id)));
      if (currentRequest !== requestId.current) return;
      setPatients(records);
      setPatientId(selected => records.some(record => record.id === selected) ? selected : '');
      setAlerts(groups.flat().sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)));
      setError('');
    } catch {
      if (currentRequest === requestId.current) {
        setAlerts([]);
        setError('Could not load alerts. Refresh to try again.');
      }
    } finally {
      if (currentRequest === requestId.current) setLoading(false);
    }
  }, []);

  const handleEvent = useCallback((event: WebSocketEvent) => {
    if (event.type === 'alert_triggered') void refresh(false);
  }, [refresh]);
  useWebSocket(undefined, handleEvent);

  useEffect(() => {
    void refresh();
    return () => { requestId.current++; };
  }, [refresh]);

  const patientLabels = new Map(patients.map(patient => [patient.id, patient.display_name || patient.display_id]));
  const scopedAlerts = alerts.filter(alert => !patientId || alert.patient_id === patientId);
  const activeCount = scopedAlerts.filter(alert => alert.status === 'active').length;
  const visibleAlerts = scopedAlerts.filter(alert =>
    view === 'all' || (view === 'active' ? alert.status === 'active' : alert.status !== 'active'),
  );

  async function acknowledge(alert: Alert) {
    setWorkingAlert(alert.id);
    setActionNotice('');
    try {
      const updated = await api.acknowledgeAlert(alert.id);
      setAlerts(items => items.map(item => item.id === updated.id ? updated : item));
      setActionNotice('Alert acknowledged. You can find it in History.');
      void refresh(false);
    } catch {
      setActionNotice('Could not acknowledge the alert. Refresh and try again.');
    } finally {
      setWorkingAlert('');
    }
  }

  async function sendAlertEmail(alert: Alert) {
    setWorkingAlert(alert.id);
    setActionNotice('');
    try {
      const result = await api.sendAlertEmail(alert.id);
      const accepted = result.results.filter(item => item.status === 'delivered').length;
      setActionNotice(accepted
        ? 'SMTP accepted the alert email for ' + accepted + ' of ' + result.results.length + ' recipients.'
        : 'No alert email was sent. Check Email settings.');
    } catch {
      setActionNotice('Could not send the alert email.');
    } finally {
      setWorkingAlert('');
    }
  }

  return <section className="mx-auto max-w-5xl space-y-5">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="flex items-center gap-3 text-2xl font-semibold text-slate-900">
        <span className="grid h-10 w-10 place-items-center rounded-xl bg-sky-50 text-sky-700"><Bell size={20}/></span>
        Alerts
      </h1>
      <button type="button" className={button} onClick={() => void refresh()} disabled={loading}>
        <RefreshCw size={15}/> Refresh
      </button>
    </header>

    <div className="rounded-2xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 px-4 py-3 sm:px-6">
        <div role="group" aria-label="Alert status" className="flex flex-wrap gap-1">
          {(['active', 'history', 'all'] as const).map(item => <button key={item} type="button"
            aria-pressed={view === item} onClick={() => setView(item)}
            className="min-h-9 rounded-lg px-3 text-sm font-medium capitalize text-slate-600 hover:bg-slate-50 aria-pressed:bg-sky-50 aria-pressed:text-sky-800">
            {item}{item === 'active' && !loading && !error && <span className="ml-2 tabular-nums">{activeCount}</span>}
          </button>)}
        </div>
        <label className="flex w-full items-center gap-2 text-sm text-slate-600 sm:w-auto">
          Patient
          <select className={field + ' min-w-0 sm:w-56'} value={patientId} onChange={event => setPatientId(event.target.value)}>
            <option value="">All patients</option>
            {patients.map(patient => <option key={patient.id} value={patient.id}>
              {patient.display_name ? patient.display_name + ' (' + patient.display_id + ')' : patient.display_id}
            </option>)}
          </select>
        </label>
      </div>

      {actionNotice && <p role="status" className="border-b border-slate-200 bg-sky-50 px-4 py-3 text-sm text-sky-800 sm:px-6">{actionNotice}</p>}
      {loading ? <p role="status" className="p-8 text-center text-sm text-slate-600">Loading alerts...</p>
        : error ? <p role="alert" className="p-8 text-center text-sm text-rose-700">{error}</p>
        : !visibleAlerts.length ? <p className="p-8 text-center text-sm text-slate-600">
          {view === 'active' ? 'No active alerts for this selection.' : view === 'history' ? 'No alert history for this selection.' : 'No alerts for this selection.'}
        </p>
        : <ul className="divide-y divide-slate-200">
          {visibleAlerts.map(alert => <li key={alert.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-4 sm:px-6">
            <div className="min-w-0 flex-1 basis-64">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className={'rounded-md px-2 py-0.5 text-xs font-semibold capitalize ' + severityStyle[alert.severity]}>{alert.severity}</span>
                <span className="break-words text-sm font-semibold text-slate-900">{patientLabels.get(alert.patient_id) || alert.patient_id}</span>
                <time dateTime={alert.created_at} className="text-xs text-slate-500">{alertDate.format(new Date(alert.created_at))}</time>
              </div>
              <p className="mt-2 text-sm leading-relaxed text-slate-800">{alert.message}</p>
              {alert.status !== 'active' && <p className="mt-1 text-xs text-slate-600">
                {alert.status === 'resolved' ? 'Resolved' : 'Acknowledged'}
                {alert.acknowledged_by && ' by ' + alert.acknowledged_by}
                {alert.acknowledged_at && ' · ' + alertDate.format(new Date(alert.acknowledged_at))}
              </p>}
            </div>
            {clinician && alert.status === 'active' && <div className="flex flex-wrap gap-2">
              {alert.severity === 'critical' && automaticEmail === false && <button type="button" className={button}
                disabled={!!workingAlert} onClick={() => void sendAlertEmail(alert)}>
                <Mail size={15}/> Send email
              </button>}
              <button type="button" className={button} disabled={!!workingAlert} onClick={() => void acknowledge(alert)}>
                <Check size={15}/> Acknowledge
              </button>
            </div>}
          </li>)}
        </ul>}
    </div>

    {clinician && <EmailSettings isAdmin={role === 'admin'} automatic={automaticEmail} onModeChange={setAutomaticEmail}/>}
  </section>;
}

function EmailSettings({isAdmin, automatic, onModeChange}: {
  isAdmin: boolean;
  automatic: DeliveryMode;
  onModeChange: (enabled: boolean) => void;
}) {
  const [smtp, setSmtp] = useState<{sender_email: string; smtp_enabled: boolean; receivers: {email: string}[]} | null>(null);
  const [recipient, setRecipient] = useState('lovishjaiswalofficial@gmail.com');
  const [sending, setSending] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let mounted = true;
    api.getSmtpStatus().then(status => { if (mounted) setSmtp(status); }).catch(() => {});
    api.getDeliveryMode().then(mode => { if (mounted) onModeChange(mode.automatic_email); }).catch(() => {});
    return () => { mounted = false; };
  }, [onModeChange]);

  async function sendTest() {
    setSending(true);
    setNotice('');
    const address = recipient.trim();
    try {
      const result = await api.sendTestSmtpAlert(address);
      const status = result.results[0]?.status;
      setNotice(status === 'delivered' ? 'SMTP accepted the test email for ' + address + '.'
        : status === 'mocked' ? 'SMTP is disabled. No email was sent.' : 'SMTP could not send the test email.');
    } catch {
      setNotice('Could not send the test email. Check the address and try again.');
    } finally {
      setSending(false);
    }
  }

  async function changeMode(enabled: boolean) {
    setSaving(true);
    setNotice('');
    try {
      const mode = await api.setDeliveryMode(enabled);
      onModeChange(mode.automatic_email);
    } catch {
      setNotice('Could not update automatic email delivery.');
    } finally {
      setSaving(false);
    }
  }

  return <details className="group rounded-2xl border border-slate-200 bg-white">
    <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-4 text-sm font-semibold text-slate-900 sm:px-6">
      <Mail size={17} className="text-sky-700"/> Email settings
      <ChevronDown size={17} className="ml-auto text-slate-500 group-open:rotate-180"/>
    </summary>
    <div className="space-y-4 border-t border-slate-200 px-4 py-4 text-sm sm:px-6">
      {smtp ? <dl className="grid gap-2 text-slate-600">
        <div><dt className="inline font-medium text-slate-800">Sender </dt><dd className="inline break-all">{smtp.sender_email}</dd></div>
        <div><dt className="inline font-medium text-slate-800">Alert recipients </dt>
          <dd className="inline break-all">{smtp.receivers.map(receiver => receiver.email).join(', ') || 'None configured'}</dd></div>
        {!smtp.smtp_enabled && <div className="text-amber-800">SMTP is disabled.</div>}
      </dl> : <p className="text-slate-600">SMTP details unavailable.</p>}
      {isAdmin ? <label className="flex items-center gap-2 text-slate-800">
        <input type="checkbox" checked={automatic === true} disabled={automatic === null || saving}
          onChange={event => void changeMode(event.target.checked)}/>
        Email new critical alerts automatically
      </label> : <p className="text-slate-600">
        {automatic === null ? 'Automatic email status unavailable.' : automatic ? 'Automatic critical alert emails are on.' : 'Automatic critical alert emails are off.'}
      </p>}
      <form className="flex flex-wrap items-end gap-3" onSubmit={event => { event.preventDefault(); void sendTest(); }}>
        <label className="block w-full text-slate-800 sm:w-80">
          Test recipient
          <input type="email" required value={recipient} disabled={sending} className={field + ' mt-1'}
            onChange={event => { setRecipient(event.target.value); setNotice(''); }}/>
        </label>
        <button disabled={sending || smtp?.smtp_enabled === false} className={button}>{sending ? 'Sending...' : 'Send test email'}</button>
      </form>
      {notice && <p role="status" className="rounded-lg bg-sky-50 p-3 text-sky-800">{notice}</p>}
    </div>
  </details>;
}
