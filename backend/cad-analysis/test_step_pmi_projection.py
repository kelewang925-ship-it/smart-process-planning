import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from PIL import Image

from step_pmi_projection import export_step_graphics, project


class StepPmiProjectionTests(unittest.TestCase):
    def test_a092_projects_separate_source_groups_and_preserves_depth(self):
        root = Path(__file__).resolve().parents[2]
        source = root / '零件解析文件/A092-0003.catia-recognition/A092-0003huosaigan.stp'
        ids = ['PMI:#11447', 'PMI:#14365', 'PMI:#33997', 'PMI:#14625']
        with TemporaryDirectory() as work:
            output = Path(work)
            summary = export_step_graphics(source, output, ids)
            self.assertEqual([item['status'] for item in summary], ['available'] * 4)
            folder = output / '14365'
            evidence = json.loads((folder / 'source-reference.json').read_text(encoding='utf-8'))
            projection = json.loads((folder / 'projection.json').read_text(encoding='utf-8'))
            self.assertEqual(evidence['annotationId'], 'PMI:#14365')
            self.assertEqual(evidence['presentation']['curveSetId'], '#14362')
            self.assertEqual(len(evidence['presentation']['curveEntityIds']), 8)
            self.assertEqual(projection['plane']['sourceEntityId'], '#47470')
            self.assertAlmostEqual(projection['planeOffsetMm'], 7.11418819427)
            self.assertAlmostEqual(projection['maximumResidualMm'], 0)
            self.assertTrue((output / '14625/presentation.svg').is_file())
            with Image.open(folder / 'original.png') as image:
                self.assertEqual(image.getpixel((0, 0)), 255)
            with Image.open(folder / 'ocr-input.png') as image:
                self.assertEqual(image.getextrema(), (0, 255))

    def test_rotated_plane_retains_offset_and_round_trips_world_points(self):
        presentation = {'status': 'available', 'sourcePlanes': [
            {'originMm': [10, 20, 30], 'normal': [0, 1, 0], 'xDirection': [0, 0, 1]}],
            'polylines': [[[11, 25, 32], [14, 25, 34]]]}
        metadata, paths = project(presentation, tolerance_mm=0.01)
        self.assertEqual(metadata['status'], 'available')
        self.assertEqual(paths[0].tolist(), [[2, 1, 5], [4, 4, 5]])
        reconstructed = paths[0] @ metadata['axesWorld'] + metadata['plane']['originMm']
        self.assertEqual(reconstructed.tolist(), presentation['polylines'][0])

    def test_non_coplanar_strokes_require_review(self):
        presentation = {'status': 'available', 'sourcePlanes': [
            {'originMm': [0, 0, 0], 'normal': [0, 0, 1], 'xDirection': [1, 0, 0]}],
            'polylines': [[[0, 0, 0], [1, 1, 0], [2, 2, 1]]]}
        metadata, _ = project(presentation, tolerance_mm=0.01)
        self.assertEqual(metadata['status'], 'needs_review')
        self.assertEqual(metadata['issue'], 'NON_COPLANAR_CURVES')
        self.assertEqual(metadata['maximumResidualMm'], 1)
