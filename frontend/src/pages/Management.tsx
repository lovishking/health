import {useEffect, useRef, useState} from 'react';
import {Link} from 'react-router-dom';
import {Allocation, api, Assignment, DirectoryAccount} from '../api/client';
import {useAccount} from '../profiles';
import type {Patient} from '../types';

export function Management() {
  const {role} = useAccount();
  return role === 'admin' ? <AdminManagement/> : <CareConnections/>;
}

function AdminManagement() {
  const [patients, setPatients] = useState<Patient[]>([]);
  const [accounts, setAccounts] = useState<DirectoryAccount[]>([]);
  const [allocations, setAllocations] = useState<Allocation[]>([]);
  const [displayId, setDisplayId] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [patientId, setPatientId] = useState('');
  const [doctorId, setDoctorId] = useState('');
  const [message, setMessage] = useState('');
  const [loadIssues, setLoadIssues] = useState<string[]>([]);
  const [allocationsReady, setAllocationsReady] = useState(false);
  const [busy, setBusy] = useState(true);
  const patientSelect = useRef<HTMLSelectElement>(null);

  const doctorDirectory = accounts.filter(account => account.role !== 'patient')
    .sort((a, b) => a.username.localeCompare(b.username));
  const doctors = doctorDirectory.filter(account => account.role === 'doctor' && account.is_active !== false);
  const selectedPatient = patients.find(patient => patient.id === patientId);
  const assigned = allocations.filter(link => link.patient_id === patientId);
  const available = doctors.filter(doctor => !assigned.some(link => link.approved && link.doctor_id === doctor.id));
  const field = 'block border border-slate-300 rounded-xl p-3 w-full mt-1';
  const panel = 'rounded-2xl border bg-white p-5 space-y-4';

  async function refresh() {
    const [records, users, links] = await Promise.allSettled([
      api.getPatients(), api.getUsers(), api.getAllocations(),
    ]);
    const issues: string[] = [];
    if (records.status === 'fulfilled') {
      setPatients(records.value.sort((a, b) => a.display_id.localeCompare(b.display_id)));
    } else {
      issues.push('Could not load patient records.');
    }
    if (users.status === 'fulfilled') {
      setAccounts(users.value);
    } else {
      issues.push('Could not load doctor accounts.');
    }
    setAllocationsReady(links.status === 'fulfilled');
    if (links.status === 'fulfilled') {
      setAllocations(links.value);
    } else {
      const status = links.reason?.response?.status;
      issues.push(status === 404 || status === 405
        ? 'The running backend needs a restart to enable doctor assignments.'
        : 'Could not load doctor assignments. Refresh to try again.');
    }
    setLoadIssues(issues);
  }

  async function reload() {
    setBusy(true);
    try {
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void reload();
  }, []);

  async function run(action: () => Promise<unknown>, success: string) {
    setBusy(true);
    setMessage('');
    try {
      await action();
      setMessage(success);
      await refresh();
    } catch (error: any) {
      const detail = error.response?.data?.detail;
      setMessage(typeof detail === 'string' ? detail : 'Could not save the change.');
    } finally {
      setBusy(false);
    }
  }

  return <section className="max-w-5xl mx-auto space-y-5">
    <div className="flex items-center justify-between gap-3">
      <h1 className="text-2xl font-bold">Patient management</h1>
      <button className="primary-control" disabled={busy} onClick={reload}>Refresh</button>
    </div>
    {message && <p role="status" className="rounded-lg bg-sky-50 text-sky-900 p-3">{message}</p>}
    {loadIssues.length > 0 && <div role="status" className="rounded-lg bg-amber-50 text-amber-900 p-3">
      {loadIssues.map(issue => <p key={issue}>{issue}</p>)}
    </div>}
    <div className="grid gap-5 lg:grid-cols-2">
      <section className={panel}>
        <h2 className="font-bold text-lg">Patient directory ({patients.length})</h2>
        {!patients.length && <p className="text-sm">{busy ? 'Loading patients…' : 'No patient records to display.'}</p>}
        {patients.map(patient => <div className="flex items-center justify-between border-t py-3 gap-3" key={patient.id}>
          <div className="min-w-0 break-words">
            <strong>{patient.display_name || patient.display_id}</strong>
            <p className="text-sm text-slate-600">{patient.display_id}</p>
          </div>
          <button className="primary-control shrink-0" type="button" onClick={() => {
            setPatientId(patient.id);
            setDoctorId('');
            patientSelect.current?.focus();
          }}>Manage</button>
        </div>)}
      </section>
      <section className={panel}>
        <h2 className="font-bold text-lg">Doctor directory ({doctorDirectory.length})</h2>
        {!doctorDirectory.length && <p className="text-sm">{busy ? 'Loading doctors…' : 'No doctor accounts to display.'}</p>}
        {doctorDirectory.map(account => <div className="flex items-center justify-between border-t py-3 gap-3" key={account.id}>
          <div className="min-w-0 break-words">
            <strong>{account.username}</strong>
            <p className="text-sm text-slate-600">
              {account.is_active === false ? 'Inactive' : account.role === 'admin' ? 'Super Doctor' :
                account.role === 'doctor' ? 'Approved' : 'Pending approval'}
            </p>
          </div>
          {account.is_active !== false && account.role === 'pending_doctor' &&
            <button className="primary-control shrink-0" disabled={busy} onClick={() => run(() => api.approve(account.id), 'Doctor approved.')}>Approve</button>}
        </div>)}
      </section>
    </div>
    <div className="grid gap-5 md:grid-cols-2">
      <form className={panel} onSubmit={event => {
        event.preventDefault();
        if (!displayId.trim()) return;
        run(async () => {
          const patient = await api.createPatient({display_id: displayId.trim(), display_name: displayName.trim() || undefined});
          setPatientId(patient.id);
          setDoctorId('');
          setDisplayId('');
          setDisplayName('');
        }, 'Patient added.');
      }}>
        <h2 className="font-bold text-lg">Add a patient</h2>
        <label className="block">Patient ID
          <input className={field} required pattern="[A-Za-z0-9_\\-]+" maxLength={64} value={displayId}
            onChange={event => setDisplayId(event.target.value)} placeholder="Example: PAT-001"/>
        </label>
        <label className="block">Display name (optional)
          <input className={field} maxLength={128} value={displayName} onChange={event => setDisplayName(event.target.value)}/>
        </label>
        <button className="primary-control" disabled={busy || !displayId.trim()}>Add patient</button>
      </form>
      <form className={panel} onSubmit={event => {
        event.preventDefault();
        if (!allocationsReady || !patientId || !doctorId) return;
        run(async () => {
          await api.allocate(patientId, doctorId);
          setDoctorId('');
        }, 'Patient assigned to the doctor.');
      }}>
        <h2 className="font-bold text-lg">Assign a doctor</h2>
        <label className="block">Patient
          <select ref={patientSelect} className={field} required value={patientId} onChange={event => {
            setPatientId(event.target.value);
            setDoctorId('');
          }}>
            <option value="">Select a patient</option>
            {patients.map(patient => <option key={patient.id} value={patient.id}>
              {patient.display_name ? patient.display_name + ' · ' : ''}{patient.display_id}
            </option>)}
          </select>
        </label>
        <label className="block">Approved doctor
          <select className={field} required disabled={!allocationsReady || !selectedPatient || !available.length}
            value={doctorId} onChange={event => setDoctorId(event.target.value)}>
            <option value="">{doctors.length ? 'Select a doctor' : 'No approved doctors'}</option>
            {available.map(doctor => <option key={doctor.id} value={doctor.id}>{doctor.username}</option>)}
          </select>
        </label>
        <button className="primary-control" disabled={busy || !allocationsReady || !selectedPatient || !doctorId}>Assign doctor</button>
      </form>
    </div>
    {selectedPatient && allocationsReady && <section className={panel}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-bold text-lg">Doctors for {selectedPatient.display_name || selectedPatient.display_id}</h2>
        <Link to={'/monitor?patient=' + encodeURIComponent(selectedPatient.display_id)}>Open monitoring</Link>
      </div>
      {!assigned.length && <p className="text-sm text-slate-500">No doctors assigned.</p>}
      {assigned.map(link => <div className="flex items-center justify-between border-t pt-3 gap-3" key={link.doctor_id}>
        <span>{link.doctor_username}{!link.approved && ' · Pending'}</span>
        <button className="text-rose-700 font-medium" disabled={busy} onClick={() => {
          if (confirm('Remove this doctor from the patient’s care team?'))
            run(() => api.removeAllocation(patientId, link.doctor_id), 'Assignment removed.');
        }}>Remove</button>
      </div>)}
    </section>}
  </section>;
}

function CareConnections() {
  const {role} = useAccount();
  const patient = role === 'patient';
  const [links, setLinks] = useState<Assignment[]>([]);
  const [username, setUsername] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function refresh() {
    setLinks(await api.assignments());
  }
  async function run(action: () => Promise<unknown>, success: string) {
    setBusy(true);
    setMessage('');
    try {
      await action();
      await refresh();
      setMessage(success);
    } catch (error: any) {
      const detail = error.response?.data?.detail;
      setMessage(typeof detail === 'string' ? detail : 'Could not update the list. Please refresh.');
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    const update = () => refresh().catch(() => setMessage('Could not load requests.'));
    update();
    const timer = window.setInterval(update, 10000);
    return () => clearInterval(timer);
  }, []);

  return <section className="max-w-3xl mx-auto space-y-5">
    <section className="rounded-2xl border bg-white p-5 space-y-4">
      <h1 className="text-xl font-bold">{patient ? 'My doctors' : 'My patients'}</h1>
      <p className="text-sm text-slate-600">{patient ? 'Accept a request to share your readings and alerts with a doctor.' : 'Enter the username of a registered patient. They can accept your request under My doctors.'}</p>
      {!patient && <form className="flex gap-3 flex-wrap" onSubmit={e => {
        e.preventDefault();
        run(async () => {await api.invite(username.trim()); setUsername('');}, 'Request sent.');
      }}>
        <input className="border rounded-xl p-3 flex-1 min-w-0" required aria-label="Patient username" placeholder="Patient username" value={username} onChange={e => setUsername(e.target.value)}/>
        <button disabled={busy || !username.trim()} className="primary-control">Add patient</button>
      </form>}
      {message && <p role="status" className="p-3 rounded-lg bg-sky-50 text-sky-900 text-sm">{message}</p>}
      {!links.length && <p className="text-slate-500 text-sm">No connections or pending requests.</p>}
      {links.map(link => <div key={link.id} className="flex items-center gap-4 flex-wrap border-t py-4 text-sm">
        <div className="mr-auto"><strong className="block">{link.username}</strong>{link.approved ? 'Connected' : 'Pending approval'}</div>
        {patient && !link.approved && <button className="primary-control" disabled={busy} onClick={() => run(() => api.accept(link.id), 'Access granted.')}>Accept</button>}
        {!patient && link.approved && <Link className="primary-control" to={'/monitor?patient='+link.id}>Monitor</Link>}
        <button className="text-rose-700 font-medium" disabled={busy} onClick={() => {
          if (confirm('Remove '+link.username+' from this list? The account and health history will be kept.'))
            run(() => api.remove(link.id), 'Removed from your list.');
        }}>{link.approved ? 'Remove' : patient ? 'Decline' : 'Cancel request'}</button>
      </div>)}
    </section>
  </section>;
}
