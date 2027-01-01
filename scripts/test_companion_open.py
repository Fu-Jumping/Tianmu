import json
import unittest

from companion_open import VIDEOS
from companion_open_score import evaluate
from companion_probe import validate


class OpenProbeTest(unittest.TestCase):
    def test_no_taxonomy_and_no_unknown_prior(self):
        group = dict(title="新问题", prior=None, ids=[1])
        result = dict(groups=[group], skip=[2])
        validate(result, 2, {}, open_ended=True)
        with self.assertRaises(ValueError):
            validate(result, 2, {})
        group["prior"] = "absent"
        with self.assertRaises(ValueError):
            validate(result, 2, {}, open_ended=True)

    def test_exact_groups_can_link_to_wrong_history(self):
        def batch(v, ids, prior, history):
            group = dict(title="问题", ids=ids, prior=prior)
            skip = [i for i in range(1, len(VIDEOS[v-1])+1) if i not in ids]
            return dict(video=v, history=history, seconds=1,
                        raw=json.dumps(dict(groups=[group], skip=skip)))

        first = batch(1, [1, 2], None, {})
        second = batch(2, [7, 11], "F1_1", {"F1_1": "问题"})
        scores = evaluate([first, second])
        self.assertEqual(scores["exact"], 2)
        self.assertEqual(scores["cross_linked"], 4)
        self.assertEqual(scores["cross_correct"], 0)
        self.assertEqual(scores["missed"], 14)
        second["error"] = "invalid"
        self.assertEqual(evaluate([first, second])["missed"], 16)
