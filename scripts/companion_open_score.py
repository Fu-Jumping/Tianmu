"""Score evidence partitions independently of generated title wording."""
import json
import sys
from collections import Counter, defaultdict
from itertools import combinations

from companion_open import VIDEOS
from companion_probe import validate
from feedback_holdout import read


def evaluate(runs):
    if not runs or [r["video"] for r in runs] != list(range(1, len(runs) + 1)):
        raise ValueError("expected ordered video prefix")
    stats = Counter()
    gold, prediction = {}, {}
    history = {}
    for run in runs:
        v = run["video"]
        rows = VIDEOS[v-1]
        if set(run["history"]) != set(history):
            raise ValueError("unexpected finding IDs")
        stats["seconds"] += run["seconds"]
        stats["tokens"] += run.get("usage", {}).get("total_tokens", 0)
        expected = defaultdict(set)
        for i, (_, _, label) in enumerate(rows, 1):
            if label:
                expected[label].add(i)
                gold[v, i] = label
        stats["expected"] += len(expected)
        if "error" in run:
            stats["failed"] += 1
            continue
        result = json.loads(run["raw"])
        validate(result, len(rows), history, open_ended=True)
        for j, group in enumerate(result["groups"], 1):
            key = group["prior"] or f"F{v}_{j}"
            history.setdefault(key, group["title"])
            ids = set(group["ids"])
            stats["groups"] += 1
            stats["exact"] += ids in expected.values()
            stats["mixed"] += len({gold[v, i] for i in ids if (v, i) in gold}) > 1
            for i in ids:
                prediction[v, i] = key
                stats["noise"] += (v, i) not in gold
    stats["missed"] = len(gold.keys() - prediction.keys())
    for a, b in combinations(gold, 2):
        same = gold[a] == gold[b]
        linked = a in prediction and prediction[a] == prediction.get(b)
        if a[0] == b[0]:
            stats["split"] += same and not linked and a in prediction and b in prediction
        else:
            stats["cross_expected"] += same
            stats["cross_linked"] += linked
            stats["cross_correct"] += linked and same
            if b[0] == len(runs):
                stats["last_expected"] += same
                stats["last_linked"] += linked
                stats["last_correct"] += linked and same
    return dict(stats)


if __name__ == "__main__":
    records = read(sys.argv[1])
    if [(r["variant"], r["video"]) for r in records] != [
            ("clean", i) for i in range(1, len(VIDEOS)+1)] + [("rotated", len(VIDEOS))]:
        raise ValueError("incomplete or repeated run")
    print("baseline videos", evaluate(records[:3]))
    print("clean", evaluate(records[:-1]))
    print("rotated", evaluate(records[:-2] + records[-1:]))
