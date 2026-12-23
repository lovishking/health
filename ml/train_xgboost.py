"""Train the offline XGBoost classifier on individual vital snapshots."""

import argparse
import json
from pathlib import Path

import numpy as np
from xgboost import DMatrix, XGBClassifier

from .evaluate import evaluate_predictions
from .prepare_dataset import CLASSES, FEATURES, balanced_class_weights, dataset_fingerprint, feature_values, load_partitions


def load_xgboost(path: str | Path) -> XGBClassifier:
    model = XGBClassifier()
    model.load_model(path)
    metadata = json.loads(model.get_booster().attr("rthdss_features") or "null")
    if metadata != list(FEATURES) or model.n_classes_ != len(CLASSES):
        raise ValueError("Unexpected feature order or class count in the XGBoost artifact.")
    return model


def explain_snapshot(model: XGBClassifier, snapshot: np.ndarray) -> dict:
    """Return TreeSHAP contributions to each raw class score, including its baseline."""
    values = np.asarray(snapshot, dtype=np.float32)
    if values.shape != (len(FEATURES),):
        raise ValueError("Provide one snapshot in the documented feature order.")
    end = model.best_iteration + 1
    contributions = model.get_booster().predict(
        DMatrix(values[None, :]), pred_contribs=True, strict_shape=True, iteration_range=(0, end),
    )[0]
    return {
        label: {"baseline": float(row[-1]), "features": dict(zip(FEATURES, map(float, row[:-1])))}
        for label, row in zip(CLASSES, contributions)
    }


def train_xgboost_pipeline(
    data_path: str = "data/labeled_vitals.csv",
    output_model_path: str = "ml/models/xgboost_static_v1.json",
    *,
    seed: int = 42,
    trees: int = 200,
    balance_classes: bool = False,
) -> dict:
    train, val, test = load_partitions(data_path, seed)
    targets = train["target"].to_numpy()
    if set(targets) != set(range(len(CLASSES))):
        raise ValueError("The training split must contain all three risk labels.")
    model = XGBClassifier(
        objective="multi:softprob", num_class=len(CLASSES), eval_metric="mlogloss",
        n_estimators=trees, max_depth=4, learning_rate=0.05, tree_method="hist",
        early_stopping_rounds=15, random_state=seed, n_jobs=2,
    )
    val_targets = val["target"].to_numpy()
    weights = balanced_class_weights(targets) if balance_classes else None
    train_features, val_features = feature_values(train), feature_values(val)
    print(f"[XGBoost] Fitting up to {trees} trees with {len(train):,} training and {len(val):,} validation snapshots.", flush=True)
    print("[XGBoost] validation_0 is the training split. validation_1 is the validation split.", flush=True)
    model.fit(
        train_features, targets, eval_set=[(train_features, targets), (val_features, val_targets)],
        sample_weight=None if weights is None else weights[targets],
        sample_weight_eval_set=None if weights is None else [weights[targets], weights[val_targets]],
        verbose=max(1, trees // 25),
    )
    completed = model.get_booster().num_boosted_rounds()
    print(f"[XGBoost] Completed {completed} rounds. Best validation round {model.best_iteration + 1}, "
          f"log loss {float(model.best_score):.4f}.", flush=True)
    print(f"[XGBoost] Evaluating {len(test):,} held-out snapshots.", flush=True)
    probabilities = model.predict_proba(feature_values(test))
    metrics = evaluate_predictions(test["target"].to_numpy(), probabilities.argmax(axis=1), probabilities=probabilities)
    model.get_booster().set_attr(rthdss_features=json.dumps(FEATURES), rthdss_split_seed=str(seed),
                                 rthdss_dataset=dataset_fingerprint(data_path))
    output = Path(output_model_path)
    output.parent.mkdir(parents=True, exist_ok=True)
    model.save_model(output)
    print(f"[XGBoost] Saved {output}", flush=True)
    return {"model": str(output), "seed": seed, "test": metrics}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv", help="Path to a CSV containing labeled vital readings")
    parser.add_argument("--output", default="ml/models/xgboost_static_v1.json")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--trees", type=int, default=200)
    parser.add_argument("--balance-classes", action="store_true")
    args = parser.parse_args()
    print(json.dumps(train_xgboost_pipeline(args.csv, args.output, seed=args.seed, trees=args.trees,
                                            balance_classes=args.balance_classes), indent=2))
