"""Load labeled vital readings and prepare models without crossing patient boundaries."""

from hashlib import file_digest
from pathlib import Path

import numpy as np
import pandas as pd

FEATURES = ("heart_rate", "spo2", "systolic_bp", "diastolic_bp", "respiratory_rate", "temperature")
CLASSES = ("Stable", "Warning", "Critical")


def dataset_fingerprint(path: str | Path) -> str:
    with Path(path).open("rb") as source:
        return file_digest(source, "sha256").hexdigest()


def create_patient_level_split(
    patient_ids: list[str], train_ratio: float = 0.7, val_ratio: float = 0.15,
    random_seed: int = 42,
) -> tuple[list[str], list[str], list[str]]:
    """Return disjoint, reproducible groups of patient IDs."""
    ids = sorted(set(patient_ids))
    if len(ids) < 3:
        raise ValueError("At least three distinct patients are needed for train, validation, and test.")
    if train_ratio <= 0 or val_ratio <= 0 or train_ratio + val_ratio >= 1:
        raise ValueError("Training and validation ratios must be positive and leave room for testing.")
    shuffled = np.random.default_rng(random_seed).permutation(ids).tolist()
    train_end = min(len(ids) - 2, max(1, int(len(ids) * train_ratio)))
    val_end = min(len(ids) - 1, train_end + max(1, int(len(ids) * val_ratio)))
    return shuffled[:train_end], shuffled[train_end:val_end], shuffled[val_end:]


def load_readings(path: str | Path) -> pd.DataFrame:
    """Read a CSV with externally supplied labels for a consistent prediction task."""
    rows = pd.read_csv(path, dtype={"patient_id": "string"}, keep_default_na=False, na_values=[""])
    required = {"patient_id", "event_timestamp", "label", *FEATURES}
    if missing := required.difference(rows.columns):
        raise ValueError(f"Missing CSV columns: {', '.join(sorted(missing))}")
    rows["patient_id"] = rows["patient_id"].str.strip()
    if rows.empty or rows["patient_id"].isna().any() or rows["patient_id"].eq("").any():
        raise ValueError("Each row needs a patient ID.")
    rows["event_timestamp"] = pd.to_datetime(rows["event_timestamp"], utc=True, format="mixed", errors="raise")
    if rows["event_timestamp"].isna().any() or rows.duplicated(["patient_id", "event_timestamp"]).any():
        raise ValueError("Each patient needs a timestamp on every row and at most one row per timestamp.")
    for feature in FEATURES:
        rows[feature] = pd.to_numeric(rows[feature], errors="raise")
        if np.isinf(rows[feature]).any():
            raise ValueError(f"{feature} contains an infinite value.")
    mapping = {label: idx for idx, label in enumerate(CLASSES)}
    rows["target"] = rows["label"].map(mapping)
    if rows["target"].isna().any():
        raise ValueError(f"Labels must be one of: {', '.join(CLASSES)}.")
    rows["target"] = rows["target"].astype(np.int64)
    return rows.sort_values(["patient_id", "event_timestamp"]).reset_index(drop=True)


def load_partitions(path: str | Path, seed: int) -> tuple[pd.DataFrame, pd.DataFrame, pd.DataFrame]:
    """Use the same label mapping and patient split for both models."""
    rows = load_readings(path)
    train, val, test = create_patient_level_split(rows["patient_id"].tolist(), random_seed=seed)
    return rows[rows["patient_id"].isin(train)], rows[rows["patient_id"].isin(val)], rows[rows["patient_id"].isin(test)]


def feature_values(rows: pd.DataFrame) -> np.ndarray:
    return rows.loc[:, list(FEATURES)].to_numpy(dtype=np.float32)


def balanced_class_weights(targets: np.ndarray) -> np.ndarray:
    counts = np.bincount(targets, minlength=len(CLASSES))
    if len(counts) != len(CLASSES) or (counts == 0).any():
        raise ValueError("Class weighting requires all three labels in the training partition.")
    return (len(targets) / (len(CLASSES) * counts)).astype(np.float32)


def make_sequences(rows: pd.DataFrame, length: int) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Build one chronological window per eligible endpoint and retain its original row index."""
    if length < 2:
        raise ValueError("Sequence length must be at least two.")
    windows, labels, endpoints = [], [], []
    for _, patient in rows.groupby("patient_id", sort=False):
        patient = patient.sort_values("event_timestamp")
        values = feature_values(patient)
        targets = patient["target"].to_numpy()
        indices = patient.index.to_numpy()
        for end in range(length - 1, len(patient)):
            windows.append(values[end - length + 1:end + 1])
            labels.append(targets[end])
            endpoints.append(indices[end])
    values = np.stack(windows) if windows else np.empty((0, length, len(FEATURES)), dtype=np.float32)
    return values, np.asarray(labels, dtype=np.int64), np.asarray(endpoints, dtype=np.int64)
