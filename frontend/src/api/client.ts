import axios from 'axios';
import { Patient, VitalReading, RiskPrediction, Alert } from '../types';

const API_BASE = 'http://localhost:8000/api/v1';

export const apiClient = axios.create({
  baseURL: API_BASE,
  headers: {
    'Content-Type': 'application/json',
  },
  timeout: 10000,
});

apiClient.interceptors.request.use((config) => {
  const token = sessionStorage.getItem('auth_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

export interface Account {
  id: string;
  username: string;
  role: 'admin' | 'patient' | 'doctor' | 'pending_doctor';
}

export interface DirectoryAccount extends Account {
  is_active?: boolean;
}

export interface Assignment {
  id: string;
  username: string;
  approved: boolean;
}

export interface Allocation {
  patient_id: string;
  doctor_id: string;
  doctor_username: string;
  approved: boolean;
}

export function signOut() {
  sessionStorage.removeItem('auth_token');
  window.location.replace('/');
}

apiClient.interceptors.response.use(r => r, error => {
  if (error.response?.status === 401 && sessionStorage.getItem('auth_token')) signOut();
  return Promise.reject(error);
});

export const api = {
  getMe: async () => (await apiClient.get<Account>('/users/me')).data,
  getUsers: async (): Promise<DirectoryAccount[]> => {
    const accounts: DirectoryAccount[] = [];
    for (;;) {
      const result = await apiClient.get<DirectoryAccount[]>('/users', {
        params: {skip: accounts.length, limit: 100},
      });
      accounts.push(...result.data);
      if (result.data.length < 100) return accounts;
    }
  },
  approve: (id: string) => apiClient.post('/users/' + id + '/approve'),
  assignments: async () => (await apiClient.get<Assignment[]>('/assignments')).data,
  invite: (username: string) => apiClient.post('/assignments', { username }),
  accept: (id: string) => apiClient.post('/assignments/' + id + '/accept'),
  remove: (id: string) => apiClient.delete('/assignments/' + id),
  getAllocations: async () => (await apiClient.get<Allocation[]>('/assignments/admin')).data,
  allocate: (patientId: string, doctorId: string) =>
    apiClient.put(`/assignments/admin/${encodeURIComponent(patientId)}/${encodeURIComponent(doctorId)}`),
  removeAllocation: (patientId: string, doctorId: string) =>
    apiClient.delete(`/assignments/admin/${encodeURIComponent(patientId)}/${encodeURIComponent(doctorId)}`),

  // Patients
  getPatients: async (): Promise<Patient[]> => {
    const rows: Patient[] = [];
    for (;;) {
      const res = await apiClient.get<Patient[]>('/patients',{params:{skip:rows.length,limit:100}});
      rows.push(...res.data);
      if(res.data.length<100) return rows;
    }
  },
  getPatient: async (patientId: string): Promise<Patient> => {
    const res = await apiClient.get<Patient>(`/patients/${patientId}`);
    return res.data;
  },
  createPatient: async (patient: { display_id: string; display_name?: string }): Promise<Patient> => {
    const res = await apiClient.post<Patient>('/patients', patient);
    return res.data;
  },

  // Readings
  getReadings: async (patientId: string, limit = 50): Promise<VitalReading[]> => {
    const res = await apiClient.get<VitalReading[]>(`/patients/${encodeURIComponent(patientId)}/readings`, {params: {limit}});
    return res.data;
  },
  postReading: async (patientId: string, reading: Partial<VitalReading>): Promise<VitalReading> => {
    const res = await apiClient.post<VitalReading>(`/patients/${patientId}/readings`, reading);
    return res.data;
  },

  // Risk Predictions
  getLatestRisk: async (patientId: string): Promise<RiskPrediction> => {
    const res = await apiClient.get<RiskPrediction>(`/patients/${encodeURIComponent(patientId)}/risk`);
    return res.data;
  },
  getPredictions: async (patientId: string, limit = 20): Promise<RiskPrediction[]> => {
    const res = await apiClient.get<RiskPrediction[]>(`/patients/${patientId}/predictions?limit=${limit}`);
    return res.data;
  },

  // Alerts
  getDeliveryMode: async (): Promise<{ automatic_email: boolean }> => {
    const res = await apiClient.get('/alerts/delivery-mode');
    return res.data;
  },
  setDeliveryMode: async (automatic_email: boolean): Promise<{ automatic_email: boolean }> => {
    const res = await apiClient.put('/alerts/delivery-mode', { automatic_email });
    return res.data;
  },
  sendAlertEmail: async (alertId: string): Promise<{ results: { status: string }[] }> => {
    const res = await apiClient.post(`/alerts/${alertId}/send-email`);
    return res.data;
  },
  getAllAlerts: async (statusFilter?: string, limit = 50): Promise<Alert[]> => {
    const params = new URLSearchParams({ limit: String(limit) });
    if (statusFilter) params.append('status_filter', statusFilter);
    const res = await apiClient.get<Alert[]>(`/alerts?${params.toString()}`);
    return res.data;
  },
  getAlerts: async (patientId: string, limit = 50): Promise<Alert[]> => {
    const res = await apiClient.get<Alert[]>(`/patients/${encodeURIComponent(patientId)}/alerts`, {params: {limit}});
    return res.data;
  },
  acknowledgeAlert: async (alertId: string): Promise<Alert> => {
    const res = await apiClient.post<Alert>(`/alerts/${alertId}/acknowledge`, {});
    return res.data;
  },

  // Replay & Real-time Dataset Streaming
  getReplayStatus: async (): Promise<ReplayStatus> => {
    const res = await apiClient.get<ReplayStatus>('/replay/status');
    return res.data;
  },
  getReplayDatasets: async (): Promise<any> => {
    const res = await apiClient.get('/replay/datasets');
    return res.data;
  },
  startReplay: async (patientId: string, speed = 1.0, source = 'physionet_2012', loop = true): Promise<ReplayStatus> => {
    const res = await apiClient.post<ReplayStatus>('/replay/start', {
      patient_id: patientId,
      speed,
      source,
      loop,
    });
    return res.data;
  },
  pauseReplay: async (): Promise<ReplayStatus> => {
    const res = await apiClient.post<ReplayStatus>('/replay/pause');
    return res.data;
  },
  resumeReplay: async (): Promise<ReplayStatus> => {
    const res = await apiClient.post<ReplayStatus>('/replay/resume');
    return res.data;
  },
  stopReplay: async (): Promise<ReplayStatus> => {
    const res = await apiClient.post<ReplayStatus>('/replay/stop');
    return res.data;
  },

  // SMTP Notifications
  getSmtpStatus: async (): Promise<any> => {
    const res = await apiClient.get('/alerts/smtp-status');
    return res.data;
  },
  sendTestSmtpAlert: async (recipient: string): Promise<any> => {
    const res = await apiClient.post('/alerts/test-smtp', { recipients: [recipient] }, { timeout: 60000 });
    return res.data;
  },
};

export interface ReplayStatus {
  is_running: boolean;
  is_paused: boolean;
  patient_id: string;
  source: string;
  speed: number;
  sent_count: number;
  current_step: number;
  total_records: number;
  last_reading: any;
}
