import {FormEvent, useState} from 'react';
import {Activity, Stethoscope, UserRound} from 'lucide-react';
import {Account, api, apiClient} from '../api/client';

export function AuthPage({onLogin}: {onLogin: (user: Account) => void}) {
  const [signup, setSignup] = useState(false);
  const [role, setRole] = useState<'patient' | 'doctor'>('patient');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      const data = {role, username: username.trim(), password};
      if (signup) {
        await apiClient.post('/users', data);
        setSignup(false);
        setPassword('');
        setMessage(role === 'doctor' ? 'Account created. An administrator must approve your account before you sign in.' : 'Account created. Sign in to view your dashboard.');
        return;
      }
      const result = await apiClient.post('/users/login', data);
      sessionStorage.setItem('auth_token', result.data.access_token);
      const user = await api.getMe();
      history.replaceState(null, '', user.role === 'patient' ? '/monitor' : '/management');
      onLogin(user);
    } catch (error: any) {
      sessionStorage.removeItem('auth_token');
      const detail = error.response?.data?.detail;
      setMessage(typeof detail === 'string' ? detail : 'Could not complete the request. Check your details and connection.');
    } finally {
      setBusy(false);
    }
  }

  return <main className="min-h-screen grid place-items-center bg-gradient-to-br from-sky-50 via-white to-teal-50 p-5">
    <section className="w-full max-w-md rounded-3xl bg-white border border-slate-200 p-7 sm:p-9 shadow-xl shadow-sky-900/5">
      <div className="flex items-center gap-3 font-bold text-lg"><span className="brand-mark"><Activity size={20}/></span> RT-HDSS</div>
      <h1 className="text-2xl font-bold mt-7 mb-5">{signup ? 'Create an account' : 'Sign in to your workspace'}</h1>
      <form onSubmit={submit}>
        <fieldset disabled={busy} className="space-y-5 text-sm font-medium">
          <div className="flex rounded-xl bg-slate-100 p-1">
            {['Sign in','Sign up'].map((label,i) => <button key={label} type="button" aria-pressed={signup === !!i}
              className="flex-1 py-2 rounded-lg aria-pressed:bg-white aria-pressed:shadow-sm aria-pressed:text-sky-700"
              onClick={() => {setSignup(!!i); setMessage(''); setPassword('');}}>{label}</button>)}
          </div>
          <div role="group" aria-label="Role" className="flex gap-3">
            {(['patient','doctor'] as const).map(r => <button type="button" key={r} aria-pressed={r === role}
              onClick={() => {setRole(r); setMessage('');}}
              className="flex flex-1 gap-2 items-center justify-center capitalize border border-slate-200 rounded-xl py-3 aria-pressed:bg-sky-50 aria-pressed:border-sky-500 aria-pressed:text-sky-800">
              {r === 'patient' ? <UserRound size={18}/> : <Stethoscope size={18}/>}{r}</button>)}
          </div>
          <label className="block">Username
            <input className="block w-full rounded-xl border border-slate-300 mt-2 p-3" required autoComplete="username"
              pattern={signup ? '[a-zA-Z0-9_.\\-]+' : undefined} title={signup ? 'Letters, numbers, underscores, dots and hyphens' : undefined}
              maxLength={signup ? 64 : 255} value={username} onChange={e => setUsername(e.target.value)}/>
          </label>
          <label className="block">Password
            <input type="password" className="block w-full rounded-xl border border-slate-300 mt-2 p-3" required
              minLength={signup ? 8 : undefined} maxLength={256} placeholder={signup ? 'At least 8 characters' : ''}
              autoComplete={signup ? 'new-password' : 'current-password'} value={password} onChange={e => setPassword(e.target.value)}/>
          </label>
          {message && <p role="status" className="text-sky-900 bg-sky-50 rounded-lg p-3">{message}</p>}
          <button className="w-full rounded-xl bg-sky-700 text-white py-3 font-bold hover:bg-sky-800">{busy ? 'Please wait...' : signup ? 'Sign up' : 'Sign in'}</button>
        </fieldset>
      </form>
    </section>
  </main>;
}
