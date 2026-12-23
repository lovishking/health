"""Download a reproducible cohort from the official PhysioNet S3 bucket and prepare six vitals."""

import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
from random import Random
from time import sleep
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, quote
from urllib.request import urlopen
from xml.etree import ElementTree

import numpy as np
import pandas as pd

from .prepare_dataset import FEATURES

BUCKET = "https://physionet-open.s3.amazonaws.com"
PREFIX = "challenge-2019/1.0.0/training/"
COLUMNS = dict(zip(("HR", "O2Sat", "SBP", "DBP", "Resp", "Temp"), FEATURES))
XML_NS = {"s3": "http://s3.amazonaws.com/doc/2006-03-01/"}


def fetch(url: str) -> bytes:
    for attempt in range(3):
        try:
            with urlopen(url, timeout=30) as response:
                return response.read()
        except (URLError, TimeoutError) as error:
            if attempt == 2 or isinstance(error, HTTPError) and 400 <= error.code < 500 and error.code != 429:
                raise
            sleep(0.5 * (2 ** attempt))
    raise AssertionError("Download retry loop did not return")


def patient_objects() -> list[str]:
    keys, token = [], None
    while True:
        query = {"list-type": "2", "prefix": PREFIX}
        if token:
            query["continuation-token"] = token
        page = ElementTree.fromstring(fetch(BUCKET + "/?" + urlencode(query)))
        keys.extend(key.text for key in page.findall("s3:Contents/s3:Key", XML_NS)
                    if key.text and key.text.endswith(".psv"))
        token = page.findtext("s3:NextContinuationToken", namespaces=XML_NS)
        if not token:
            break
    return sorted(keys)


def prepare_patient(path: Path, patient_id: str) -> pd.DataFrame | None:
    raw = pd.read_csv(path, sep="|", usecols=[*COLUMNS, "ICULOS", "SepsisLabel"])
    raw = raw.sort_values("ICULOS").reset_index(drop=True)
    hours = raw["ICULOS"].to_numpy()
    labels = raw["SepsisLabel"].to_numpy()
    if not len(raw) or not np.isfinite(hours).all() or not np.isin(labels, [0, 1]).all() or not np.all(np.diff(hours) == 1):
        raise ValueError(f"Invalid hourly or label data in {path.name}")
    if np.any(np.diff(labels) < 0):
        raise ValueError(f"Sepsis labels move backward in {path.name}")
    positive = np.flatnonzero(labels == 1)
    if positive.size and positive[0] == 0:
        return None  # The six-hour-shifted transition may predate the observed stay.
    target = np.full(len(raw), "Stable", dtype=object)
    if positive.size:
        first = positive[0]
        onset_hour = hours[first] + 6
        target[first:] = np.where(hours[first:] < onset_hour, "Warning", "Critical")
    rows = raw.rename(columns=COLUMNS).loc[:, list(FEATURES)].copy()
    rows.insert(0, "event_timestamp", pd.Timestamp("2000-01-01", tz="UTC") + pd.to_timedelta(hours, unit="h"))
    rows.insert(0, "patient_id", patient_id)
    rows["label"] = target
    return rows


def download_cohort(output: Path, cache: Path, patients: int, seed: int = 42, workers: int = 12) -> dict:
    if patients < 0 or workers < 1:
        raise ValueError("Patient limit cannot be negative and workers must be positive.")
    keys = patient_objects()
    if not keys:
        raise ValueError("No patient files found in the official bucket.")
    selected = sorted(Random(seed).sample(keys, min(patients, len(keys)))) if patients else keys
    print(f"Selected {len(selected):,} of {len(keys):,} published patients.", flush=True)
    cache.mkdir(parents=True, exist_ok=True)

    def load(key: str) -> pd.DataFrame | None:
        member = Path(key)
        patient_id = member.parent.name + "-" + member.stem
        path = cache / (patient_id + ".psv")
        if not path.is_file():
            payload = fetch(BUCKET + "/" + quote(key))
            part = path.with_suffix(".part")
            part.write_bytes(payload)
            part.replace(path)
        return prepare_patient(path, patient_id)

    output.parent.mkdir(parents=True, exist_ok=True)
    incomplete = output.with_suffix(output.suffix + ".part")
    counts = Counter()
    excluded = 0
    included = 0
    with incomplete.open("w", encoding="utf-8", newline="") as stream, ThreadPoolExecutor(max_workers=workers) as pool:
        for number, rows in enumerate(pool.map(load, selected), 1):
            if rows is None:
                excluded += 1
            else:
                rows.to_csv(stream, index=False, header=included == 0)
                counts.update(rows["label"])
                included += 1
            if number % 200 == 0:
                print(f"Prepared {number:,}/{len(selected):,} patient files.", flush=True)
    if not included:
        raise ValueError("No eligible patient records were prepared.")
    incomplete.replace(output)
    report = {
        "source": "PhysioNet Challenge 2019 v1.0.0",
        "source_url": "https://physionet.org/content/challenge-2019/1.0.0/",
        "bucket_prefix": PREFIX,
        "seed": seed,
        "selected_patients": len(selected),
        "included_patients": included,
        "excluded_left_censored": excluded,
        "label_counts": dict(counts),
        "vitals": COLUMNS,
        "csv": str(output),
    }
    output.with_suffix(".manifest.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=Path("data/physionet-2019/labeled_vitals.csv"))
    parser.add_argument("--cache", type=Path, default=Path("data/physionet-2019/raw"))
    parser.add_argument("--patients", type=int, default=1000, help="Random cohort size. Zero selects all records.")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--workers", type=int, default=12)
    args = parser.parse_args()
    print(json.dumps(download_cohort(args.output, args.cache, args.patients, args.seed, args.workers), indent=2))
