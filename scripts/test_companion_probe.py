import json
import unittest

from companion_cases import BATCHES
from companion_probe import validate
from companion_score import evaluate


class CompanionTest(unittest.TestCase):
    def test_reject_invalid_batch(self):
        for evidence, prior in [([1, 1], None), ([1], None), ([1, 3], None),
                                ([True, 2], None), ([1, 2], "unknown")]:
            group = dict(topic="path", title="PATH", prior=prior, ids=evidence)
            with self.assertRaises(ValueError):
                validate(dict(groups=[group], skip=[]), 2, {})

    def test_wrong_group_and_missing_predictions(self):
        runs = [dict(mode="text", video=i, seconds=0, error="invalid") for i in (1, 2, 3)]
        group = dict(topic="version", prior=None, title="JDK", ids=[1, 3])
        runs[0] = dict(mode="text", video=1, seconds=1, raw=json.dumps(
            dict(groups=[group], skip=[2, *range(4, 13)])))
        result = evaluate(runs, "text")
        self.assertEqual(result["stats"]["mixed"], 1)
        self.assertEqual(result["stats"]["missed_groups"], 20)
        self.assertEqual(result["stats"]["exact"], 0)
        self.assertEqual(result["micro"]["tp"], 1)
        self.assertEqual(result["micro"]["fp"], 1)
        self.assertEqual(result["micro"]["fn"], 27)

    def test_perfect_history_and_failed_batch(self):
        runs, history = [], {}
        for video, batch in enumerate(BATCHES, 1):
            groups, skip = [], []
            for topic in sorted({row[2] for row in batch}):
                ids = [i for i, row in enumerate(batch, 1) if row[2] == topic]
                if not topic:
                    skip = ids
                    continue
                groups.append(dict(topic=topic, title=topic, prior=history.get(topic), ids=ids))
                history.setdefault(topic, f"F{video}_{len(groups)}")
            runs.append(dict(mode="history", video=video, seconds=1,
                             raw=json.dumps(dict(groups=groups, skip=skip))))
        result = evaluate(runs, "history")
        self.assertEqual(result["micro"]["precision"], 1)
        self.assertEqual(result["micro"]["recall"], 1)
        stats = result["stats"]
        self.assertEqual(stats["exact"], stats["expected"])
        self.assertGreater(stats["cross_same"], 0)
        self.assertEqual(stats["cross_correct"], stats["cross_same"])
        runs[-1]["error"] = "invalid"
        result = evaluate(runs, "history")
        self.assertEqual(result["stats"]["failures"], 1)
        self.assertLess(result["micro"]["recall"], 1)
        with self.assertRaises(ValueError):
            evaluate(runs[:-1], "history")
