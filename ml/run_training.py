"""Train and evaluate the offline models from local, de-identified CSVs."""

import argparse
import json
from pathlib import Path
from time import monotonic

if __name__ == "__main__":
    print("[Run] Loading training libraries. The first import can take a moment.", flush=True)

import pandas as pd
import torch

from .hybrid import OfflineHybrid
from .prepare_dataset import FEATURES, dataset_fingerprint, load_partitions, load_readings
from .train_lstm import train_lstm_pipeline
from .train_xgboost import train_xgboost_pipeline

CSV_COLUMNS = ["patient_id", "event_timestamp", *FEATURES, "label"]


def combine_csvs(paths: list[Path], attachments: list[tuple[str, str]], destination: Path) -> Path:
    frames = [load_readings(path).loc[:, CSV_COLUMNS] for path in paths]
    for assigned_id, path in attachments:
        assigned_id = assigned_id.strip()
        if not assigned_id:
            raise ValueError("An attached patient ID cannot be blank.")
        frame = pd.read_csv(path, dtype={"patient_id": "string"}, keep_default_na=False, na_values=[""])
        if "patient_id" in frame and not frame["patient_id"].str.strip().eq(assigned_id).fillna(False).all():
            raise ValueError(f"{path} contains a patient ID different from {assigned_id!r}.")
        frame["patient_id"] = assigned_id
        if missing := set(CSV_COLUMNS).difference(frame.columns):
            raise ValueError(f"{path} is missing columns: {', '.join(sorted(missing))}")
        frames.append(frame.loc[:, CSV_COLUMNS])
    if not frames:
        raise ValueError("Supply a labeled CSV with --csv or use --attach for each patient file.")
    combined = pd.concat(frames, ignore_index=True)
    partial = destination.with_suffix(".csv.part")
    combined.to_csv(partial, index=False)
    try:
        load_readings(partial)
        partial.replace(destination)
    finally:
        partial.unlink(missing_ok=True)
    return destination


def main() -> None:
    started = monotonic()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--csv", action="append", type=Path, default=[], help="Labeled cohort CSV. Repeat for multiple files.")
    parser.add_argument("--attach", nargs=2, action="append", default=[], metavar=("PATIENT_ID", "CSV"),
                        help="Add a labeled file for one patient using a pseudonymous ID. Can be repeated.")
    parser.add_argument("--output", type=Path, required=True, help="New directory for the run and its model artifacts")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--sequence-length", type=int, default=12)
    parser.add_argument("--epochs", type=int, default=10)
    parser.add_argument("--trees", type=int, default=100)
    parser.add_argument("--alpha", type=float, default=0.5)
    parser.add_argument("--balance-classes", action="store_true",
                        help="Weight classes inversely to their frequency in each model's training examples")
    args = parser.parse_args()
    if not (args.csv or args.attach):
        parser.error("provide at least one --csv or --attach")
    if args.sequence_length < 2 or args.epochs < 1 or args.trees < 1 or not 0 <= args.alpha <= 1:
        parser.error("require at least 2 readings per window, 1 epoch, 1 tree, and an alpha in [0, 1]")
    args.output.mkdir(parents=True, exist_ok=False)
    torch.set_num_threads(2)

    if len(args.csv) == 1 and not args.attach:
        data = args.csv[0]
    else:
        data = combine_csvs(args.csv, args.attach, args.output / "cohort.csv")
    print(f"[Run] Validating labeled readings and splitting by patient from {data}", flush=True)
    partitions = load_partitions(data, args.seed)
    split_summary = {
        name: {"patients": int(rows["patient_id"].nunique()), "rows": len(rows),
               "labels": {key: int(count) for key, count in rows["label"].value_counts().items()}}
        for name, rows in zip(("train", "validation", "test"), partitions)
    }
    print(json.dumps(split_summary, indent=2), flush=True)
    xgb_path = args.output / "xgboost_static_v1.json"
    lstm_path = args.output / "lstm_temporal_v1.pt"
    print("[Run] Training XGBoost.", flush=True)
    static = train_xgboost_pipeline(str(data), str(xgb_path), seed=args.seed, trees=args.trees,
                                    balance_classes=args.balance_classes)
    print("[Run] Training LSTM.", flush=True)
    temporal = train_lstm_pipeline(str(data), str(lstm_path), args.sequence_length, seed=args.seed, epochs=args.epochs,
                                   balance_classes=args.balance_classes)
    print("[Run] Combining model predictions for matched held-out windows.", flush=True)
    hybrid = OfflineHybrid(xgb_path, lstm_path)
    report = {
        "csv": str(data), "dataset_sha256": dataset_fingerprint(data), "features": list(FEATURES),
        "split_seed": args.seed, "sequence_length": args.sequence_length, "epochs_requested": args.epochs,
        "trees_requested": args.trees, "static_weight": args.alpha, "balance_classes": args.balance_classes,
        "partitions": split_summary,
        "xgboost_all_test_readings": static, "lstm_test_windows": temporal,
        "hybrid_test_windows": hybrid.evaluate(data, args.alpha),
    }
    path = args.output / "report.json"
    path.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    metrics = report["hybrid_test_windows"]
    print(f"[Hybrid] {metrics['sample_count']:,} test windows | accuracy {metrics['accuracy']:.1%} | "
          f"macro F1 {metrics['macro_f1']:.3f}", flush=True)
    for label in ("Warning", "Critical"):
        result = metrics["per_class"][label]
        recall = f"{result['recall']:.1%}" if result["support"] else "unavailable"
        print(f"[Hybrid] {label} recall {recall} ({result['support']:,} labeled test windows)", flush=True)
    print(f"[Run] Finished in {monotonic() - started:.1f}s. Report saved to {path}", flush=True)


if __name__ == "__main__":
    main()
