import unittest

from core.ports.creation.runtime import _offline_timeout


class OfflineTimeout(unittest.TestCase):
    def test_check_uses_plan_frames_instead_of_marker_count(self):
        self.assertEqual(_offline_timeout(dict(check=True, plan={"frames": 5628}, frames=[0, 5627])), 1527)

    def test_preview_uses_requested_frames_and_doctor_keeps_default(self):
        self.assertEqual(_offline_timeout(dict(plan={"frames": 5628}, frames=[0, 24, 48])), 126)
        self.assertEqual(_offline_timeout(dict(doctor={})), 120)
