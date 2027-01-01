"""Replay anonymous finding snapshots locally. No live inbox or delivery adapter."""
import json
import sys
from collections import Counter
from datetime import datetime, timedelta, timezone

LOCAL = timezone(timedelta(hours=8))


def require(condition):
    if not condition:
        raise ValueError("invalid snapshot")


def eligible(pair):
    require(isinstance(pair, list) and len(pair) == 2)
    people, total = pair
    require(type(people) is int and type(total) is int and 0 <= people <= total)
    return people if people >= 3 and people * 10 >= total else 0


def replay(rows):
    todos, pending, previous = {}, set(), {}
    decisions = []
    last = None
    for line, row in enumerate(rows, 1):
        try:
            require(isinstance(row, dict) and row.keys() == {
                "at", "finding", "comment", "danmaku", "code_error",
                "authorized", "verified", "muted", "veto"})
            key = row["finding"]
            require(type(key) is int and key > 0)
            for field in ("authorized", "verified", "muted", "veto", "code_error"):
                require(type(row[field]) is bool)
            at = datetime.fromisoformat(row["at"])
            require(at.tzinfo is not None and (last is None or at >= last))
            last = at = at.astimezone(LOCAL)
            counts = (eligible(row["comment"]), eligible(row["danmaku"]))
        except (TypeError, ValueError, OverflowError):
            raise ValueError(f"invalid snapshot at line {line}") from None

        # Viewer pseudonyms are source-specific. Never add the two populations.
        valid = row["authorized"] and row["verified"]
        if valid and any(counts):
            todos[key] = "candidate"
        elif valid and row["code_error"] and (row["comment"][0] or row["danmaku"][0]):
            todos[key] = "verify_only"
        else:
            todos.pop(key, None)

        prior = previous.get(key)
        changed = not prior or any(n >= old + 2 for n, old in zip(counts, prior[1]))
        if todos.get(key) != "candidate" or row["muted"] or row["veto"] or not changed:
            action = "cancel" if key in pending else "silent"
            pending.discard(key)
        elif not 8 <= at.hour < 22 or prior and at - prior[0] < timedelta(days=1):
            action = "waiting" if key in pending else "defer"
            pending.add(key)
        else:
            action = "would_notify"
            pending.discard(key)
            previous[key] = (at, (row["comment"][0], row["danmaku"][0]))
        decisions.append(action)
    return todos, decisions


def trial(rows, review):
    _, actions = replay(rows)
    candidates = {row["finding"] for row, action in zip(rows, actions) if action == "would_notify"}
    require(isinstance(review, dict) and review.keys() == {"cost_micros", "labels"})
    cost, labels = review["cost_micros"], review["labels"]
    require(type(cost) is int and cost >= 0 and isinstance(labels, list))
    outcomes = Counter()
    adopted = [0, 0]
    remaining = candidates.copy()
    for label in labels:
        require(isinstance(label, dict) and label.keys() == {"finding", "result"})
        key, result = label["finding"], label["result"]
        require(type(key) is int and key in remaining)
        remaining.remove(key)
        require(result in ("unsupported", "inaccurate", "declined", "unanswered", "week1", "week2"))
        outcomes[result] += 1
        if result in ("week1", "week2"):
            adopted[int(result[-1]) - 1] += 1
    require(not remaining)
    return dict(candidates=len(candidates), outcomes=outcomes, weekly_adopted=adopted,
                cost_micros=cost, cost_per_adoption_micros=cost / sum(adopted) if sum(adopted) else None)


if __name__ == "__main__":
    if len(sys.argv) not in (2, 3):
        sys.exit("usage: companion_shadow.py snapshots.jsonl [review.json]")
    try:
        with open(sys.argv[1], encoding="utf-8") as source:
            rows = [json.loads(line) for line in source]
        if len(sys.argv) == 3:
            with open(sys.argv[2], encoding="utf-8") as source:
                report = trial(rows, json.load(source))
        else:
            todos, actions = replay(rows)
            report = dict(snapshots=len(actions), todos=Counter(todos.values()), decisions=Counter(actions),
                          review_lines=[i for i, a in enumerate(actions, 1) if a == "would_notify"])
        print(json.dumps(report))
    except (ValueError, OSError, OverflowError):
        sys.exit("Cannot read or validate snapshots or review")
