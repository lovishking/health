"""Train the offline PyTorch LSTM classifier on patient-specific time windows."""

import argparse
import copy
import json
from pathlib import Path
from time import monotonic

import numpy as np
import torch
from torch import nn
from torch.utils.data import DataLoader, TensorDataset

from .evaluate import evaluate_predictions
from .prepare_dataset import CLASSES, FEATURES, balanced_class_weights, dataset_fingerprint, feature_values, load_partitions, make_sequences


class VitalLSTM(nn.Module):
    def __init__(self, hidden_size: int = 32):
        super().__init__()
        self.recurrent = nn.LSTM(2 * len(FEATURES), hidden_size, batch_first=True)
        self.classifier = nn.Linear(hidden_size, len(CLASSES))

    def forward(self, values: torch.Tensor) -> torch.Tensor:
        outputs, _ = self.recurrent(values)
        return self.classifier(outputs[:, -1])


def fit_normalizer(values: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Fit only on the training partition. Fully missing features get neutral defaults."""
    center = np.zeros(values.shape[-1], dtype=np.float32)
    scale = np.ones_like(center)
    for index, column in enumerate(values.T):
        observed = column[np.isfinite(column)]
        if observed.size:
            center[index] = observed.mean()
            deviation = observed.std()
            if deviation > 0:
                scale[index] = max(deviation, 1e-6)
    return center, scale


def normalize(windows: np.ndarray, center: np.ndarray, scale: np.ndarray) -> np.ndarray:
    """Mean-impute and append a missing-value indicator for each vital."""
    missing = ~np.isfinite(windows)
    scaled = (np.where(missing, center, windows) - center) / scale
    return np.concatenate([scaled, missing.astype(np.float32)], axis=-1).astype(np.float32)


@torch.inference_mode()
def predict_sequences(model: VitalLSTM, windows: np.ndarray, metadata: dict) -> np.ndarray:
    if windows.ndim != 3 or windows.shape[1:] != (metadata["seq_length"], len(FEATURES)):
        raise ValueError("Input windows do not match the saved sequence length and feature order.")
    if len(windows) == 0:
        return np.empty((0, len(CLASSES)), dtype=np.float32)
    values = normalize(windows, np.asarray(metadata["center"]), np.asarray(metadata["scale"]))
    model.eval()
    return torch.cat([model(batch).softmax(dim=-1) for batch in torch.from_numpy(values).split(256)]).numpy()


def load_lstm(path: str | Path) -> tuple[VitalLSTM, dict]:
    metadata = torch.load(path, map_location="cpu", weights_only=True)
    if metadata["features"] != list(FEATURES) or metadata["classes"] != list(CLASSES):
        raise ValueError("Unexpected feature or class order in the LSTM artifact.")
    model = VitalLSTM(metadata["hidden_size"])
    model.load_state_dict(metadata["state"])
    return model.eval(), metadata


def train_lstm_pipeline(
    data_path: str = "data/labeled_vitals.csv",
    output_model_path: str = "ml/models/lstm_temporal_v1.pt",
    seq_length: int = 12,
    *,
    seed: int = 42,
    epochs: int = 25,
    hidden_size: int = 32,
    balance_classes: bool = False,
) -> dict:
    if epochs < 1 or hidden_size < 1:
        raise ValueError("Epoch count and hidden size must be positive.")
    print(f"[LSTM] Building patient windows of {seq_length} consecutive observations.", flush=True)
    torch.manual_seed(seed)
    train, val, test = load_partitions(data_path, seed)
    train_x, train_y, _ = make_sequences(train, seq_length)
    val_x, val_y, _ = make_sequences(val, seq_length)
    test_x, test_y, _ = make_sequences(test, seq_length)
    if not len(train_x) or not len(val_x) or not len(test_x):
        raise ValueError("Each split needs a patient with enough readings to form a sequence.")
    if set(train_y) != set(range(len(CLASSES))):
        raise ValueError("The training windows must contain all three risk labels at their endpoints.")

    center, scale = fit_normalizer(feature_values(train))
    train_batches = DataLoader(
        TensorDataset(torch.from_numpy(normalize(train_x, center, scale)), torch.from_numpy(train_y)),
        batch_size=64, shuffle=True, generator=torch.Generator().manual_seed(seed),
    )
    val_batches = DataLoader(
        TensorDataset(torch.from_numpy(normalize(val_x, center, scale)), torch.from_numpy(val_y)),
        batch_size=256,
    )
    model = VitalLSTM(hidden_size)
    optimizer = torch.optim.AdamW(model.parameters(), lr=0.001)
    weights = torch.from_numpy(balanced_class_weights(train_y)) if balance_classes else None
    loss_fn = nn.CrossEntropyLoss(weight=weights)
    total_val_weight = len(val_y) if weights is None else float(weights[val_y].sum())
    best_loss, best_state, stale_epochs = float("inf"), None, 0
    batches = len(train_batches)
    print(f"[LSTM] {len(train_x):,} training, {len(val_x):,} validation, and {len(test_x):,} held-out windows.", flush=True)
    for epoch in range(1, epochs + 1):
        started = monotonic()
        model.train()
        for step, (values, labels) in enumerate(train_batches, start=1):
            optimizer.zero_grad()
            batch_loss = loss_fn(model(values), labels)
            batch_loss.backward()
            nn.utils.clip_grad_norm_(model.parameters(), max_norm=1.0)
            optimizer.step()
            if step in {1, (batches + 1) // 2, batches}:
                print(f"[LSTM] Epoch {epoch}/{epochs} | batch {step}/{batches} | "
                      f"training batch loss {batch_loss.item():.4f}", flush=True)

        model.eval()
        with torch.inference_mode():
            loss_sum = sum(float(nn.functional.cross_entropy(model(values), labels, weight=weights, reduction="sum"))
                           for values, labels in val_batches)
            loss = loss_sum / total_val_weight
        if loss < best_loss:
            best_loss, best_state, stale_epochs = loss, copy.deepcopy(model.state_dict()), 0
            status = "new best"
        else:
            stale_epochs += 1
            status = f"no improvement for {stale_epochs} epoch(s)"
        print(f"[LSTM] Epoch {epoch}/{epochs} | validation loss {loss:.4f} | "
              f"{status} | {monotonic() - started:.1f}s", flush=True)
        if stale_epochs >= 5:
            print("[LSTM] Early stopping after five epochs without validation improvement.", flush=True)
            break

    if best_state is None:
        raise ValueError("Training did not produce a finite validation loss.")
    model.load_state_dict(best_state)
    metadata = {
        "state": best_state, "features": list(FEATURES), "classes": list(CLASSES),
        "center": center.tolist(), "scale": scale.tolist(), "seq_length": seq_length,
        "hidden_size": hidden_size, "seed": seed, "dataset": dataset_fingerprint(data_path),
    }
    print(f"[LSTM] Evaluating {len(test_x):,} held-out windows using the best validation checkpoint.", flush=True)
    probabilities = predict_sequences(model, test_x, metadata)
    metrics = evaluate_predictions(test_y, probabilities.argmax(axis=1), probabilities=probabilities)
    output = Path(output_model_path)
    output.parent.mkdir(parents=True, exist_ok=True)
    torch.save(metadata, output)
    print(f"[LSTM] Saved {output}", flush=True)
    return {"model": str(output), "seed": seed, "test": metrics}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv", help="Path to a CSV containing labeled vital readings")
    parser.add_argument("--output", default="ml/models/lstm_temporal_v1.pt")
    parser.add_argument("--sequence-length", type=int, default=12)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--epochs", type=int, default=25)
    parser.add_argument("--balance-classes", action="store_true")
    args = parser.parse_args()
    print(json.dumps(train_lstm_pipeline(args.csv, args.output, args.sequence_length, seed=args.seed,
                                         epochs=args.epochs, balance_classes=args.balance_classes), indent=2))
