# Real-Time Healthcare Decision Support System (RT-HDSS)

[![Python 3.11](https://img.shields.io/badge/Python-3.11-blue.svg)](https://www.python.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.110+-green.svg)](https://fastapi.tiangolo.com/)
[![React 18](https://img.shields.io/badge/React-18.3-61DAFB.svg)](https://reactjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.4-blue.svg)](https://www.typescriptlang.org/)
[![License: Academic Research](https://img.shields.io/badge/License-Academic_Research-purple.svg)]()

> **CLINICAL RESEARCH DISCLAIMER**:
> RT-HDSS is an academic research prototype designed to investigate real-time clinical telemetry streaming, multi-tier risk evaluation, explainability, and safety overrides. It does not provide medical diagnosis and must never be used as an autonomous life-critical decision maker without qualified healthcare supervision.

---

## 1. System Architecture

```
[ Historical ICU Replay / Synthetic Generator / BLE Wearable ]
                              │
                              ▼
                 [ Python Replay Engine ]
                              │ (REST Ingestion)
                              ▼
                  [ FastAPI Ingestion API ]
                              │
              ┌───────────────┴───────────────┐
              ▼                               ▼
     [ Range Validation ]             [ Idempotency ]
              │                               │
              └───────────────┬───────────────┘
                              ▼
            [ SQLite / PostgreSQL Persistent Store ]
                              │
              ┌───────────────┴───────────────┐
              ▼                               ▼
       [ XGBoost Static ]              [ LSTM Temporal ]
              │                               │
              └───────────────┬───────────────┘
                              ▼
                  [ Hybrid Fusion Model ]
                  P_H = α·P_S + (1-α)·P_T
                              │
                              ▼
              [ Clinical Safety Rule Override ]
                              │
              ┌───────────────┴───────────────┐
              ▼                               ▼
      [ SHAP Explanation ]            [ Alert Dispatched ]
              │                               │
              └───────────────┬───────────────┘
                              ▼
                 [ WebSocket Broadcaster ]
                              │
                              ▼
            [ React Clinician Monitoring Dashboard ]
```

---

## 2. Quickstart & Installation

### Prerequisites
- **Python**: 3.11+
- **Node.js**: v18+ or v20+ (Node v24 tested)
- **Git**

### Step 1: Clone and Set Up Virtual Environment

```bash
git clone <repo-url>
cd "health care system"

# Copy environment template
cp .env.example .env
```

### Step 2: Install Dependencies

**Backend:**
```bash
pip install -r backend/requirements.txt
```

**Frontend:**
```bash
cd frontend
npm install
cd ..
```

---

## 3. Running the Application

### Accounts and email

Set a private `SECRET_KEY` and configure `BOOTSTRAP_ADMIN_EMAIL` and `BOOTSTRAP_ADMIN_PASSWORD` in the local .env before first startup. The first run adds username and patient links to the database. Existing users sign in with their email as the username and their existing password. Existing administrators retain their role. Other legacy clinician accounts require approval. Browser-only demo profile assignments are retired.

- Select **Doctor** to sign in as the configured administrator. Open **Management** to approve doctor registrations. Administrators have access to all records and manage the shared replay engine and automatic delivery setting.
- Select **Patient** at signup to create a private patient record. Under **My doctors**, accept or decline requests and revoke access.
- Approved doctors can use **My patients** to request access by username. Removing a connection preserves the account and history.
- Under **Alerts**, doctors can send one test message to an editable address using the default SMTP sender. Set `SMTP_ENABLED=true` and configure the SMTP connection in .env. Tests leave automatic recipients unchanged. Server acceptance does not guarantee inbox placement.

### Start the Backend and Frontend

On Windows, double-click `start-app.bat`. It starts the backend and frontend, reuses running services, and opens `http://localhost:5173` when both are ready. It uses the project's `.venv` if present.

Close the **RT-HDSS Backend** and **RT-HDSS Frontend** windows to stop the services started by the launcher. To generate synthetic data, sign in as an administrator and use **Replay**.

You can also start services manually:

#### Backend (Terminal 1)
```bash
python -m uvicorn app.main:app --app-dir backend --reload --port 8000
```
- Interactive API Swagger Docs: [http://localhost:8000/docs](http://localhost:8000/docs)
- Health Check: [http://localhost:8000/health](http://localhost:8000/health)

#### Frontend Dashboard (Terminal 2)
```bash
cd frontend
npm run dev
```
- Clinician Dashboard: [http://localhost:5173](http://localhost:5173)

---

## Offline model training

The live dashboard still uses provisional rules. The offline pipelines train XGBoost on individual readings and a PyTorch LSTM on chronological windows, then evaluate them on held-out patients. Use a labeled CSV with these columns:

```text
patient_id,event_timestamp,heart_rate,spo2,systolic_bp,diastolic_bp,respiratory_rate,temperature,label
```

Use unique UTC timestamps within each patient and consistent `Stable`, `Warning`, or `Critical` labels. Blank vital values are allowed. Define the prediction horizon when preparing labels for the task. The trainer does not derive labels from the app's rules or from raw PhysioNet files. Both training partitions must contain all three classes, and each partition must have enough readings per patient for the selected sequence length.

```bash
python -m pip install -r ml/requirements.txt
python -m ml.train_xgboost data/labeled_vitals.csv
python -m ml.train_lstm data/labeled_vitals.csv --sequence-length 12
python -m ml.hybrid data/labeled_vitals.csv --alpha 0.5
```

The trainers save model artifacts under `ml/models/` and report held-out metrics. Use the same CSV and split seed for both models. The hybrid compares both models at the same window endpoint and blends their probabilities, with alpha controlling the XGBoost weight. `OfflineHybrid.explain_static()` returns TreeSHAP contributions to the raw XGBoost class scores. The offline scores still require calibration and clinical validation before use in the live assessment service.

### Download and train on a public cohort

Run these commands in PowerShell from the project root. They use the existing Windows virtual environment. Create it with `py -3.11 -m venv .venv` if it is missing.

```powershell
.\.venv\Scripts\python.exe -m pip install -r ml/requirements.txt
.\.venv\Scripts\python.exe -m ml.physionet2019 --patients 1000 --seed 42
.\.venv\Scripts\python.exe -m ml.run_training --csv data/physionet-2019/labeled_vitals.csv --output data/ml-runs/physionet2019-v1 --trees 60 --epochs 5 --sequence-length 12
```

- **Download and extract features.** The downloader fetches a reproducible sample from the official PhysioNet Open Data bucket. It caches the original patient files in `data/physionet-2019/raw/`, maps HR, O2Sat, SBP, DBP, Resp, and Temp to the six app features, and leaves missing measurements blank. The CSV timestamps represent hourly offsets on a synthetic UTC clock. The manifest records what was selected and excluded. Use `--patients 0` for the full public cohort and a separate output CSV. [PhysioNet Challenge 2019 v1.0.0](https://physionet.org/content/challenge-2019/1.0.0/)
- **Understand the labels.** For this research example, `Stable` means the published sepsis flag is zero, `Warning` covers the first six hours of the positive flag, and `Critical` starts six hours after that transition. Stays already positive on their first recorded hour are excluded because their transition time is unknown. These are derived sepsis timing classes for this experiment. The flag and ICU hour are excluded from the model features. [PhysioNet label definition](https://physionet.org/content/challenge-2019/1.0.0/#data-description)
- **Train and review.** The runner splits by patient before fitting either model. XGBoost uses vital snapshots. The LSTM uses 12 consecutive observations with training-only normalization and missing-value indicators. The output directory holds the model files and `report.json`, which includes partition counts, confusion matrices, per-class precision, recall and ROC AUC, and macro F1. For this cohort, pay particular attention to Warning and Critical recall. XGBoost's standalone report uses all test readings, while LSTM and hybrid reports use test readings with enough history. Choose a fresh output folder for each run.

For the class-weighted comparison, repeat the training command with `--balance-classes` and a new output folder. The weights are calculated from the training split. With the same seed and CSV, both runs use the same held-out patients.

### Attach a labeled patient CSV

Keep de-identified training files on disk under `data/`. The app's patient database is separate from these training inputs. Each row needs a timestamp, the six vital columns in the CSV format above, and a label defined for the same outcome and prediction horizon as the rest of the cohort. Blank vital cells are allowed. Use consistent units and sample timing. For 12-step hourly sepsis models, each window represents 12 hourly observations. One patient file alone cannot support an independent patient-level train, validation, and test split.

Use the same pseudonymous ID for a patient across files. If a patient file already has a `patient_id` column, its values must match the ID given to `--attach`. If that column is absent, the runner adds it. Repeated patient IDs stay together in the split, and repeated timestamps for the same patient are rejected.

```powershell
.\.venv\Scripts\python.exe -m ml.run_training --csv data/my-cohort.csv --attach RESEARCH-P001 data/p001-labeled.csv --output data/ml-runs/my-cohort-v1
```

Repeat `--attach ID FILE` for additional patient files or `--csv FILE` for additional cohort files. The combined file is written locally as `cohort.csv` in the run directory. Only combine cohorts that use the same measurement schema and label definitions. Training produces offline research artifacts and does not activate them in Monitoring or Alerts.

## 4. Running the Replay & Simulation Engine

For manual CLI ingestion, set the RT_HDSS_TOKEN environment variable to a valid administrator bearer token.

Administrators can stream physiological vitals directly from the web dashboard on the **Replay Engine** page (`http://localhost:5173/simulator`), or execute the CLI engine:

```bash
# Stream deteriorating sepsis/hypoxemia trajectory to patient DEMO-001
python -m simulator.replay_engine --patient DEMO-001 --scenario deteriorating --speed 1.0

# Stream critical bradycardia override trajectory
python -m simulator.replay_engine --patient DEMO-002 --scenario critical_override --speed 0.8
```

---

## 5. Running the Automated Test Suite

```bash
python -m pytest backend/tests -v
```

All 8 integration and unit tests cover:
1. System health and database connectivity.
2. Patient registration and duplicate conflict prevention.
3. Physiological reading ingestion and range plausibility flags.
4. Idempotent ingestion handling identical event keys.
5. Clinical safety override triggers and alert lifecycle.
