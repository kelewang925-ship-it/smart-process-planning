import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from step_pmi_ocr import original_polygon, model_manifest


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
