"""Combine XGBoost and LSTM classifier scores and evaluate them offline."""

import argparse
import json
from pathlib import Path

import numpy as np

from .evaluate import evaluate_predictions
from .prepare_dataset import CLASSES, FEATURES, dataset_fingerprint, load_partitions, make_sequences
from .train_lstm import load_lstm, predict_sequences
from .train_xgboost import explain_snapshot, load_xgboost


def fuse_probabilities(static: np.ndarray, temporal: np.ndarray, alpha: float = 0.5) -> np.ndarray:
    """Blend class probabilities in Stable, Warning, Critical order."""
    static, temporal = np.asarray(static), np.asarray(temporal)
    if not 0 <= alpha <= 1 or static.shape != temporal.shape or static.ndim < 1 or static.shape[-1] != len(CLASSES):
        raise ValueError("Provide matching class vectors and a static-model weight in [0, 1].")
    for values in (static, temporal):
        if not np.isfinite(values).all() or (values < 0).any() or not np.allclose(values.sum(axis=-1), 1.0):
            raise ValueError("Model outputs must be finite, nonnegative probability vectors that sum to one.")
    return alpha * static + (1 - alpha) * temporal


class OfflineHybrid:
    def __init__(self, xgboost_path: str | Path, lstm_path: str | Path):
        self.static = load_xgboost(xgboost_path)
        self.temporal, self.metadata = load_lstm(lstm_path)

    def predict(self, windows: np.ndarray, alpha: float = 0.5) -> np.ndarray:
        """Score windows for individual patients. Each last row is also the static snapshot."""
        windows = np.asarray(windows, dtype=np.float32)
        if windows.ndim != 3 or windows.shape[1:] != (self.metadata["seq_length"], len(FEATURES)) or not len(windows):
            raise ValueError("Supply nonempty chronological windows matching the model metadata.")
        temporal = predict_sequences(self.temporal, windows, self.metadata)
        static = self.static.predict_proba(windows[:, -1, :])
        return fuse_probabilities(static, temporal, alpha)

    def explain_static(self, snapshot: np.ndarray) -> dict:
        return explain_snapshot(self.static, snapshot)

    def evaluate(self, data_path: str | Path, alpha: float = 0.5) -> dict:
        booster = self.static.get_booster()
        seed = self.metadata["seed"]
        fingerprint = dataset_fingerprint(data_path)
        if (booster.attr("rthdss_split_seed") != str(seed)
                or booster.attr("rthdss_dataset") != fingerprint
                or self.metadata["dataset"] != fingerprint):
            raise ValueError("Held-out evaluation requires both artifacts to use this CSV and the same split seed.")
        _, _, test = load_partitions(data_path, seed)
        windows, targets, _ = make_sequences(test, self.metadata["seq_length"])
        probabilities = self.predict(windows, alpha)
        return evaluate_predictions(targets, probabilities.argmax(axis=1), probabilities=probabilities)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv", help="The labeled CSV used to train both artifacts")
    parser.add_argument("--xgboost", default="ml/models/xgboost_static_v1.json")
    parser.add_argument("--lstm", default="ml/models/lstm_temporal_v1.pt")
    parser.add_argument("--alpha", default=0.5, type=float, help="Static-model weight")
    args = parser.parse_args()
    print(json.dumps(OfflineHybrid(args.xgboost, args.lstm).evaluate(args.csv, args.alpha), indent=2))
