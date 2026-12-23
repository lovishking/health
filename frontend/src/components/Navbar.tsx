import {useAccount} from '../profiles';
import {signOut} from '../api/client';
import React, { useState } from 'react';
import { NavLink } from 'react-router-dom';
import { Home, Moon, Sun } from 'lucide-react';
import { Activity, ShieldAlert, LineChart, UserCheck, Stethoscope } from 'lucide-react';

interface NavbarProps {
  wsConnected: boolean;
}

export const Navbar: React.FC<NavbarProps> = ({ wsConnected }) => {
  const [night, setNight] = useState(document.documentElement.dataset.theme === 'night');
  function toggleTheme() {
    const theme = night ? 'light' : 'night';
    document.documentElement.dataset.theme = theme;
    setNight(!night);
    try { localStorage.setItem('rthdss-theme', theme); } catch {}
  }
  const {username, role} = useAccount();
  return (
    <>
      <header className="workspace-header sticky top-0 z-50">
        <div className="max-w-[1820px] w-full mx-auto px-4 sm:px-6 lg:px-8 2xl:px-10">
          <div className="workspace-toolbar">
            {/* Logo & Title */}
            <div className="flex items-center gap-3">
              <div className="brand-mark">
                <Activity className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-bold text-lg tracking-tight text-slate-900">RT-HDSS</span>
                  
                </div>
                <p className="text-xs text-slate-500 hidden sm:block">Clinical workspace</p>
              </div>
            </div>

            {/* Navigation Links */}
            <nav aria-label="Workspace" className="workspace-nav">
              {([
                ['/', 'Home', Home],
                ['/monitor', 'Monitoring', LineChart],
                ['/alerts', 'Alerts', ShieldAlert],
              ] as const).map(([to, label, Icon]) => (
                <NavLink key={to} to={to} end><Icon size={16}/>{label}</NavLink>
              ))}
            <NavLink to="/management"><Stethoscope size={16}/>{role==="patient"?"My doctors":role==="admin"?"Management":"My patients"}</NavLink></nav>

            {/* Right Side: Active Clinician Profile & WS Pill */}
            <div className="flex items-center gap-2.5">
              <button className="icon-control" onClick={toggleTheme} aria-label="Blue-black theme" aria-pressed={night} title={night ? 'Switch to light mode' : 'Switch to blue-black mode'}>
                {night ? <Sun size={17}/> : <Moon size={17}/>}
              </button>
              {/* Login / Clinician Button */}
              <button
                onClick={signOut} title="Sign out"
                className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200/70 text-slate-700 hover:text-slate-900 text-xs font-medium border border-slate-200/80 transition"
              >
                <UserCheck className="w-3.5 h-3.5 text-sky-600" />
                <span className="truncate max-w-[140px]">
                  {username} &middot; Sign out
                </span>
              </button>

              {/* Connection Status Pill */}
              <div role="status" className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border ${
                wsConnected
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-rose-50 text-rose-700 border-rose-200'
              }`}>
                <span
                  className={`w-2 h-2 rounded-full ${
                    wsConnected ? 'bg-emerald-500 animate-pulse' : 'bg-rose-500'
                  }`}
                />
                <span>{wsConnected ? 'Live' : 'Offline'}</span>
              </div>
            </div>
          </div>
        </div>
      </header>
    </>
  );
};
