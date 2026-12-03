import os
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from step_pmi_ocr import load_paddle, model_manifest, original_polygon


class StepPmiOcrTests(unittest.TestCase):
    def test_inverse_rotation_uses_original_image_pixel_coordinates(self):
        polygon = [[1, 2], [3, 4]]
        self.assertEqual(original_polygon(polygon, 0, 20, 10), [[1, 2], [3, 4]])
        self.assertEqual(original_polygon(polygon, 1, 20, 10), [[17, 1], [15, 3]])
        self.assertEqual(original_polygon(polygon, 2, 20, 10), [[18, 7], [16, 5]])
        self.assertEqual(original_polygon(polygon, 3, 20, 10), [[2, 8], [4, 6]])

    def test_weights_must_be_locally_provisioned(self):
        with TemporaryDirectory() as work:
            with self.assertRaises(FileNotFoundError):
                model_manifest(Path(work))

    def test_paddle_import_uses_temporary_cache_without_changing_access_after_import(self):
        original_access = os.access
        profile = os.path.expanduser('~')

        def import_module(name):
            self.assertEqual(name, 'paddle')
            self.assertFalse(os.access(profile, os.W_OK))
            self.assertEqual(os.access(profile, os.R_OK), original_access(profile, os.R_OK))
            return 'paddle module'

        with patch('step_pmi_ocr.import_module', side_effect=import_module):
            self.assertEqual(load_paddle(), 'paddle module')
        self.assertIs(os.access, original_access)
