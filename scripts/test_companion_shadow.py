import unittest

from companion_shadow import replay


def sample(day=1, hour=10, **changes):
    return dict(dict(at=f"2027-01-{day:02}T{hour:02}:00:00+08:00", finding=1,
                     comment=[3, 30], danmaku=[0, 0], code_error=False,
                     authorized=True, verified=True, muted=False, veto=False), **changes)


class ShadowTest(unittest.TestCase):
    def test_counts_are_distinct_per_source_and_share_is_required(self):
        todos, actions = replay([sample(comment=[2, 2], danmaku=[2, 2]),
                                 sample(comment=[3, 31]), sample(comment=[1, 5], code_error=True)])
        self.assertEqual({1: "verify_only"}, todos)
        self.assertEqual(["silent"] * 3, actions)

    def test_retry_and_cooldown_update_one_todo(self):
        first = sample()
        todos, actions = replay([first, first, sample(comment=[4, 30]), sample(comment=[5, 30]),
                                 sample(2, 9, comment=[5, 30]), sample(2, comment=[5, 30])])
        self.assertEqual({1: "candidate"}, todos)
        self.assertEqual(["would_notify", "silent", "silent", "defer", "waiting", "would_notify"], actions)

    def test_revalidate_before_resuming(self):
        for change in (dict(muted=True), dict(authorized=False), dict(verified=False),
                       dict(veto=True), dict(comment=[2, 30])):
            todos, actions = replay([sample(hour=22), sample(2, 8, **change)])
            self.assertEqual(["defer", "cancel"], actions)
            self.assertEqual(bool(todos), "muted" in change or "veto" in change)
        self.assertEqual(["defer", "would_notify"], replay([
            sample(at="2027-01-01T14:00:00Z"), sample(2, 8)])[1])

    def test_reject_ambiguous_input_without_echoing_data(self):
        for row in [sample(comment=[4, 2]), sample(comment=[True, 2]), sample(muted="false"),
                    sample(at="2027-01-01"), sample(text="private"), sample(hour=9)]:
            with self.assertRaisesRegex(ValueError, "^invalid snapshot at line 2$"):
                replay([sample(), row])
