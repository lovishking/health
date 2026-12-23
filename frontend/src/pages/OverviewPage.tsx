import React, { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client';
import { Patient } from '../types';
import { ArrowRight, RefreshCw, Search } from 'lucide-react';
import { useWebSocket } from '../hooks/useWebSocket';

export const OverviewPage: React.FC<{ title?: string }> = ({ title = 'Patient overview' }) => {
  const [patients, setPatients] = useState<Patient[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [tierFilter, setTierFilter] = useState<'all' | 'Critical' | 'Warning' | 'Stable'>('all');
  const wsRefreshTimerRef = useRef<number | null>(null);

  const fetchPatients = useCallback(async (showLoading = false) => {
    try {
      if (showLoading) setLoading(true);
      const data = await api.getPatients();
      setPatients(data);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  const debouncedRefresh = useCallback(() => {
    if (wsRefreshTimerRef.current !== null) {
      clearTimeout(wsRefreshTimerRef.current);
    }
    wsRefreshTimerRef.current = window.setTimeout(() => {
      fetchPatients();
      wsRefreshTimerRef.current = null;
    }, 400);
  }, [fetchPatients]);

  const handleWsEvent = useCallback((event: any) => {
    if (event.type === 'reading_update' || event.type === 'alert_triggered') {
      debouncedRefresh();
    }
  }, [debouncedRefresh]);

  const { isConnected } = useWebSocket(undefined, handleWsEvent);

  useEffect(() => {
    void fetchPatients(true);
    const interval = setInterval(() => void fetchPatients(), 10000);
    return () => {
      clearInterval(interval);
      if (wsRefreshTimerRef.current !== null) {
        clearTimeout(wsRefreshTimerRef.current);
      }
    };
  }, [fetchPatients]);

  const criticalCount = patients.filter((p) => p.latest_tier === 'Critical').length;
  const warningCount = patients.filter((p) => p.latest_tier === 'Warning').length;
  const stableCount = patients.filter((p) => p.latest_tier === 'Stable').length;

  const filteredPatients = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    function priority(tier: string | undefined | null) {
      return tier === 'Critical' ? 0 : tier === 'Warning' ? 1 : tier === 'Stable' ? 3 : 2;
    }
    return patients.filter((p) => {
      const matchesSearch =
        p.display_id.toLowerCase().includes(query) ||
        p.display_name?.toLowerCase().includes(query);
      const matchesTier = tierFilter === 'all' || p.latest_tier === tierFilter;
      return matchesSearch && matchesTier;
    }).sort((a, b) => priority(a.latest_tier) - priority(b.latest_tier)
      || b.active_alerts_count - a.active_alerts_count
      || a.display_id.localeCompare(b.display_id));
  }, [patients, searchQuery, tierFilter]);

  const tiers = ['all', 'Critical', 'Warning', 'Stable'] as const;
  return (
    <section className="overview">
      <header className="page-heading">
        <div><h1>{title}</h1><p>{isConnected ? 'Live updates connected' : 'Live updates disconnected'}</p></div>
        <button type="button" disabled={loading} className="primary-control" onClick={() => void fetchPatients(true)}>
          <RefreshCw size={15}/> Refresh
        </button>
      </header>
      <dl className="cohort-counts">{[
        ['Monitored beds', patients.length, 'total'], ['Critical', criticalCount, 'critical'],
        ['Warning', warningCount, 'warning'], ['Stable', stableCount, 'stable'],
      ].map(([label, count, tone]) => <div key={label}><dt><i className={'status-dot ' + tone}/>{label}</dt><dd>{count}</dd></div>)}</dl>
      <section aria-label="Patient directory">
        <h2 className="mb-3 font-semibold text-slate-900">Patients</h2>
        {failed && <p role="alert" className="mb-3 text-sm text-amber-800">Could not refresh patients. Any readings shown may be out of date.</p>}
        <div className="directory-tools">
          <div className="tier-tabs" aria-label="Filter by risk">{tiers.map(tier =>
            <button key={tier} aria-pressed={tierFilter === tier} onClick={() => setTierFilter(tier)}>{tier === 'all' ? 'All patients' : tier}</button>)}</div>
          <label className="directory-search"><Search size={16}/><input type="search" aria-label="Search patients" placeholder="Search patients or beds" value={searchQuery} onChange={e => setSearchQuery(e.target.value)}/></label>
        </div>
        <div className="directory">
          <div className="directory-row directory-labels"><span>Patient / bed</span><span>Risk</span><span>Active alerts</span><span>Last observation</span><span/></div>
          {filteredPatients.map(p => <Link key={p.id} to={'/monitor?patient=' + encodeURIComponent(p.display_id)} className="directory-row patient-row">
            <div><strong>{p.display_name || p.display_id}</strong>{p.display_name && <small>{p.display_id}</small>}</div>
            <span className={'risk-label ' + (p.latest_tier || 'unknown').toLowerCase()}>
              {p.latest_tier && p.latest_tier !== 'Unknown' ? p.latest_tier : 'Pending'}
            </span>
            <span className="alert-count">{p.active_alerts_count}<span className="mobile-label"> active alerts</span></span>
            <time dateTime={p.latest_reading_time || undefined}>{p.latest_reading_time
              ? new Date(p.latest_reading_time).toLocaleString([], {month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'})
              : 'Awaiting reading'}</time>
            <ArrowRight size={16} aria-label="Open monitor"/>
          </Link>)}
          {!filteredPatients.length && <p className="py-8 text-center text-sm text-slate-600">
            {loading ? 'Loading patients...' : failed ? 'Patient list unavailable.'
              : patients.length ? 'No patients match this view.' : 'No patients to display.'}
          </p>}
        </div>
      </section>
    </section>
  );
};
