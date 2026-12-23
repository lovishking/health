import {Session, useAccount} from './profiles';
import {AuthPage} from './pages/AuthPage';
import type {Account} from './api/client';
import {Management} from './pages/Management';
import {useLocation} from 'react-router-dom';
import type {Patient} from './types';
function PatientView({children}: {children: React.ReactNode}) {
  const {role} = useAccount();
  const [rows, setRows] = useState<Patient[] | null>(null);
  const [error, setError] = useState(false);
  const {pathname, search} = useLocation();
  const id = new URLSearchParams(search).get('patient');
  const overview = role !== 'patient' && pathname === '/monitor' && !id;
  useEffect(() => {
    if (overview) return;
    let live = true;
    const refresh = () => api.getPatients().then(data => {
      if (live) {setRows(data); setError(false);}
    }).catch(() => {if (live) setError(true);});
    refresh();
    const timer = window.setInterval(refresh, 15000);
    return () => {live = false; clearInterval(timer);};
  }, [overview]);
  if (overview) return <OverviewPage title="Patient monitoring"/>;
  if (error) return <p>Could not load patients.</p>;
  if (!rows) return <p>Loading patients...</p>;
  if (!rows.length) return <Link to="/management">No assigned patients. Manage requests</Link>;
  const selected = id ? rows.find(p => p.id === id || p.display_id === id) : rows[0];
  if (!selected) return <Link to="/monitor">Patient unavailable. Return to Monitoring</Link>;
  if (selected.display_id !== id)
    return <Navigate replace to={pathname+'?patient='+encodeURIComponent(selected.display_id)}/>;
  return <React.Fragment key={id}>{children}</React.Fragment>;
}
import React, { useState, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate, Link } from 'react-router-dom';
import { Navbar } from './components/Navbar';
import { OverviewPage } from './pages/OverviewPage';
import { HomePage } from './pages/HomePage';
import { PatientDetailPage } from './pages/PatientDetailPage';
import { RiskExplanationPage } from './pages/RiskExplanationPage';
import { AlertsPage } from './pages/AlertsPage';
import { SimulatorPage } from './pages/SimulatorPage';
import { useWebSocket } from './hooks/useWebSocket';
import { api } from './api/client';
import { requestBrowserNotificationPermission, sendBrowserNotification } from './utils/audio';
import { AlertTriangle, Bell, X, ArrowRight } from 'lucide-react';

interface ToastAlert {
  id: string;
  patient_id: string;
  severity: string;
  message: string;
  time: string;
}

export const App: React.FC = () => {
  const [account, setAccount] = useState<Account | null>(null);
  const [checking, setChecking] = useState(!!sessionStorage.getItem('auth_token'));
  useEffect(() => {
    localStorage.removeItem('auth_token');
    localStorage.removeItem('clinical-profiles-v1');
    if (checking) api.getMe().then(setAccount).catch(() => sessionStorage.removeItem('auth_token'))
      .finally(() => setChecking(false));
  }, [checking]);
  if (checking) return <p className="p-8">Checking session...</p>;
  if (!account) return <AuthPage onLogin={setAccount}/>;
  return <Session.Provider value={account}><Workspace/></Session.Provider>;
};
const Workspace: React.FC = () => {
  const {role}=useAccount();
  const [activeToast, setActiveToast] = useState<ToastAlert | null>(null);
  const [notificationsEnabled, setNotificationsEnabled] = useState(false);

  useEffect(() => {
    if ('Notification' in window && Notification.permission === 'granted') {
      setNotificationsEnabled(true);
    }
  }, []);

  const handleEnableNotifications = () => {
    requestBrowserNotificationPermission();
    if ('Notification' in window) {
      Notification.requestPermission().then((perm) => {
        if (perm === 'granted') {
          setNotificationsEnabled(true);
          sendBrowserNotification('Notifications Active', 'You will receive real-time clinical alerts.');
        }
      });
    }
  };

  const handleGlobalWebSocketEvent = (event: any) => {
    if (event.type === 'alert_triggered' || (event.type === 'reading_update' && event.data?.alert_created)) {
      const isCritical = event.data?.risk_tier === 'Critical' || event.data?.severity === 'critical';
      const patientId = event.patient_id || event.data?.patient_id || 'DEMO-001';
      const message =
        event.data?.message ||
        `Critical physiological deterioration detected for ${patientId} (Risk Tier: ${event.data?.risk_tier || 'Critical'})`;


      // Send desktop notification
      sendBrowserNotification(`Clinical Alert: ${patientId}`, message);

      // Show toast
      setActiveToast({
        id: event.data?.id || String(Date.now()),
        patient_id: patientId,
        severity: isCritical ? 'critical' : 'warning',
        message: message,
        time: new Date().toLocaleTimeString(),
      });
    }
  };

  const { isConnected } = useWebSocket(undefined, handleGlobalWebSocketEvent);

  return (
    <BrowserRouter>
      <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col font-sans selection:bg-sky-500 selection:text-white relative">
        <Navbar wsConnected={isConnected} />

        {/* Live Floating Alert Toast Banner */}
        {activeToast && (
          <div className="fixed top-20 right-4 sm:right-6 z-50 max-w-md w-full bg-white border border-rose-200 rounded-2xl p-4 shadow-xl glow-critical animate-bounce-once">
            <div className="flex items-start justify-between gap-3">
              <div className="p-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-600 mt-0.5">
                <AlertTriangle className="w-5 h-5 animate-pulse" />
              </div>
              <div className="flex-1 space-y-1">
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-rose-100 text-rose-700">
                    REAL-TIME {activeToast.severity} ALERT
                  </span>
                  <span className="text-xs font-mono font-bold text-slate-900">{activeToast.patient_id}</span>
                  <span className="text-[10px] text-slate-400 font-mono">{activeToast.time}</span>
                </div>
                <p className="text-xs text-slate-700 font-medium leading-relaxed">{activeToast.message}</p>
                <div className="pt-2 flex items-center justify-between gap-3">
                  <Link
                    to={`/monitor?patient=${activeToast.patient_id}`}
                    onClick={() => setActiveToast(null)}
                    className="text-xs text-sky-600 hover:text-sky-700 font-semibold inline-flex items-center gap-1"
                  >
                    View Telemetry <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                  {role !== 'patient' && <button
                    onClick={async () => {
                      if (activeToast.id) {
                        try {
                          await api.acknowledgeAlert(activeToast.id);
                        } catch {}
                      }
                      setActiveToast(null);
                    }}
                    className="px-3 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-medium text-xs shadow-sm transition"
                  >
                    Acknowledge
                  </button>}
                </div>
              </div>
              <button
                onClick={() => setActiveToast(null)}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-md"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Notification Permission Prompt if not granted */}
        {!notificationsEnabled && (
          <div className="bg-sky-50 border-b border-sky-100 py-2 px-4 text-center text-xs text-sky-900 flex items-center justify-center gap-2">
            <Bell className="w-4 h-4 text-sky-600" />
            <span>Enable desktop alerts to receive clinical notifications:</span>
            <button
              onClick={handleEnableNotifications}
              className="px-2.5 py-0.5 rounded-lg bg-sky-600 text-white font-semibold text-xs hover:bg-sky-500 shadow-sm transition"
            >
              Enable Alerts
            </button>
          </div>
        )}

        <main className="flex-1 max-w-[1820px] w-full mx-auto px-4 sm:px-6 lg:px-8 2xl:px-10 py-6">
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/overview" element={<OverviewPage />} />
            <Route path="/monitor" element={<PatientView><PatientDetailPage /></PatientView>} />
            <Route path="/risk" element={<PatientView><RiskExplanationPage /></PatientView>} />
            <Route path="/alerts" element={<AlertsPage />} />
            <Route path="/simulator" element={role==="admin"?<SimulatorPage/>:<Navigate to="/overview" replace/>} />
            <Route path="/management" element={<Management/>}/>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>

        <footer className="border-t border-slate-200/80 bg-white py-4 text-center text-xs text-slate-500">
          <div className="exhibition-footer"><strong>RT-HDSS</strong><span>Academic research prototype · Clinical decision support</span><small>Not for autonomous medical diagnosis</small></div>
        </footer>
      </div>
    </BrowserRouter>
  );
};

export default App;
