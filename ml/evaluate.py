"""Held-out metrics for the offline risk classifiers."""

import numpy as np
from sklearn.metrics import accuracy_score, confusion_matrix, precision_recall_fscore_support, roc_auc_score

from .prepare_dataset import CLASSES


def evaluate_predictions(
    y_true: list[int] | np.ndarray,
    y_pred: list[int] | np.ndarray,
    class_names: tuple[str, ...] | list[str] = CLASSES,
    *,
    probabilities: np.ndarray | None = None,
) -> dict:
    truth, predicted = np.asarray(y_true), np.asarray(y_pred)
    classes = list(range(len(class_names)))
    if truth.ndim != 1 or truth.size == 0 or truth.shape != predicted.shape:
        raise ValueError("Metrics require matching, nonempty label vectors.")
    if not np.isin(truth, classes).all() or not np.isin(predicted, classes).all():
        raise ValueError("Unexpected class index.")
    scores = None if probabilities is None else np.asarray(probabilities)
    if scores is not None and (scores.shape != (truth.size, len(classes)) or not np.isfinite(scores).all()
                               or (scores < 0).any() or not np.allclose(scores.sum(axis=1), 1.0)):
        raise ValueError("Expected one normalized probability vector per example.")
    matrix = confusion_matrix(truth, predicted, labels=classes)
    precision, recall, f1, support = precision_recall_fscore_support(
        truth, predicted, labels=classes, zero_division=0,
    )
    report = {}
    for index, label in enumerate(class_names):
        positive = truth == index
        auc = None
        if scores is not None and positive.any() and not positive.all():
            auc = float(roc_auc_score(positive, scores[:, index]))
        report[label] = {
            "precision": float(precision[index]),
            "recall": float(recall[index]),
            "f1": float(f1[index]),
            "support": int(support[index]),
            "false_negative_rate": float(1 - recall[index]) if support[index] else None,
            "roc_auc": auc,
        }
    return {
        "classes": list(class_names),
        "sample_count": int(truth.size),
        "accuracy": float(accuracy_score(truth, predicted)),
        "macro_f1": float(f1[support > 0].mean()),
        "confusion_matrix": matrix.tolist(),
        "per_class": report,
    }
