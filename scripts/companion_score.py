"""Score the fixed synthetic probe. Failed batches count as no predictions."""
import json
import sys
from collections import Counter, defaultdict
from itertools import combinations

from companion_cases import BATCHES
from companion_probe import validate
from feedback_holdout import read, score


def evaluate(logs, mode):
    runs = [row for row in logs if row["mode"] == mode]
    if [r["video"] for r in runs] != list(range(1, len(BATCHES) + 1)):
        raise ValueError("incomplete or repeated run")
    if len({r.get("json_object", False) for r in runs}) != 1:
        raise ValueError("mixed output settings")
    gold, pred = [], []
    history, assigned = {}, {}
    topics, stats = {}, Counter()
    for run, batch in zip(runs, BATCHES):
        video = run["video"]
        stats["seconds"] += run["seconds"]
        for field in ("prompt_tokens", "completion_tokens"):
            stats[field] += run.get("usage", {}).get(field, 0)
        groups = []
        if "error" in run:
            stats["failures"] += 1
        else:
            result = json.loads(run["raw"])
            validate(result, len(batch), history)
            groups = result["groups"]
        expected = defaultdict(set)
        actual = {}
        for i, (_, _, topic) in enumerate(batch, 1):
            if topic:
                expected[topic].add(i)
        stats["expected"] += len(expected)
        for j, group in enumerate(groups, 1):
            key = group["prior"] or f"F{video}_{j}"
            if mode == "history":
                history.setdefault(key, group["title"])
            ids = set(group["ids"])
            stats["groups"] += 1
            stats["exact"] += ids == expected.get(group["topic"])
            stats["mixed"] += len({batch[i-1][2] for i in ids} - {""}) > 1
            for i in ids:
                actual[i] = group["topic"]
                assigned[video, i] = key
        stats["missed_groups"] += sum(
            not any(actual.get(i) == topic for i in ids) for topic, ids in expected.items()
        )
        for i, (_, extra, topic) in enumerate(batch, 1):
            source = "danmaku" if isinstance(extra, int) else "comment"
            item = dict(video=str(video), id=str(i), source=source)
            tags = [topic] if topic else []
            # The scorer expects two slots. Both mirror the single synthetic oracle.
            gold.append(dict(**item, split="dev", a=tags, b=tags, topics=tags))
            pred.append(dict(**item, topics=[actual[i]] if i in actual else []))
            topics[video, i] = topic
            if isinstance(extra, str):
                stats["replies"] += 1
                stats["correct_replies"] += actual.get(i, "") == topic
    for a, b in combinations(topics, 2):
        if not topics[a] or not topics[b]:
            continue
        same = topics[a] == topics[b]
        linked = a in assigned and b in assigned and assigned[a] == assigned[b]
        if a[0] == b[0]:
            stats["split_pairs"] += same and a in assigned and b in assigned and not linked
        elif mode == "history":
            stats["cross_same"] += same
            stats["cross_linked"] += linked
            stats["cross_correct"] += same and linked
    return dict(stats=stats, micro=score(gold, pred, "dev")["micro"])


if __name__ == "__main__":
    records = read(sys.argv[1])
    for mode in ("text", "context", "history"):
        print(mode, json.dumps(evaluate(records, mode)))
