import unittest

from step_pmi_job_recognition import ocr_candidates


class JobRecognitionTest(unittest.TestCase):
    def test_candidates_are_scoped_deduplicated_and_keep_missing_fields(self):
        diameter = {'text': 'φ44.5 h8', 'score': 0.94, 'semanticCandidates': [{
            'ruleId': 'GPMI-DIAMETER-FIT', 'ruleVersion': '1', 'pmiCode': 'PMI02',
            'fields': {'nominalValue': 44.5, 'fitDesignation': 'h8'},
        }]}
        roughness = {'text': '9', 'score': 0.45, 'semanticCandidates': [{
            'ruleId': 'GPMI-SURFACE-ROUGHNESS-TEXT', 'ruleVersion': '1', 'pmiCode': 'PMI11',
            'fields': {'value': 9.0},
        }]}
        report = {'stepSha256': 'step', 'annotations': [
            {'annotationId': 'PMI:#1', 'attempts': [{'textBoxes': [diameter, diameter, roughness]}]},
            {'annotationId': 'PMI:#2', 'attempts': [{'textBoxes': [diameter]}]},
        ]}
        candidates = ocr_candidates(report, 'step', 'job', {'PMI:#1'})
        self.assertEqual(len(candidates), 1)
        candidate = candidates[0]
        self.assertEqual(candidate['sourceJobId'], 'job')
        self.assertEqual(candidate['stepSha256'], 'step')
        self.assertEqual(candidate['status'], 'pending')
        self.assertEqual(candidate['normalizedValue'], {
            'dimensionType': 'diameter', 'nominalValue': 44.5, 'fitDesignation': 'h8',
        })
        self.assertEqual(ocr_candidates(report, 'another-step', 'job', {'PMI:#1'}), [])

    def test_roughness_glyph_candidate_keeps_the_read_value_without_inventing_fields(self):
        report = {'stepSha256': 'step', 'annotations': [{'annotationId': 'PMI:#1', 'attempts': [{
            'method': 'roughness_glyphs',
            'textBoxes': [{'text': '0.8', 'score': 0.99, 'semanticCandidates': [{
                'ruleId': 'GPMI-SURFACE-ROUGHNESS-TEXT', 'ruleVersion': '1', 'pmiCode': 'PMI11',
                'fields': {'value': 0.8},
            }]}],
        }]}]}

        candidate, = ocr_candidates(report, 'step', 'job', {'PMI:#1'})
        self.assertEqual(candidate['kind'], 'surface_roughness')
        self.assertEqual(candidate['normalizedValue'], {'value': 0.8})
        self.assertEqual(candidate['preprocessing'], 'roughness_glyphs')
        self.assertEqual(candidate['status'], 'pending')

    def test_vector_glyph_candidate_keeps_review_gate_and_curve_provenance(self):
        glyph = {'kind': 'surface_roughness', 'symbolRevision': 'vpmi3', 'adoptable': False, 'normalizedValue': {},
                 'symbols': [{'symbolId': 'ROUGHNESS_REMOVAL', 'sourceStrokeIds': ['#20', '#22', '#26']}]}
        report = {'stepSha256': 'step', 'annotations': [
            {'annotationId': 'PMI:#1', 'attempts': [{'rotationCcwDegrees': 270, 'textBoxes': [
                {'text': '04', 'score': .99, 'polygonPx': [[1, 2], [3, 4]], 'semanticCandidates': []},
            ]}], 'symbolRecognition': glyph},
            {'annotationId': 'PMI:#2', 'attempts': [], 'symbolRecognition': glyph},
        ]}
        candidate, = ocr_candidates(report, 'step', 'job', {'PMI:#1'})
        self.assertEqual(candidate['recognitionMethod'], 'VECTOR_MATCH')
        self.assertEqual(candidate['sourceJobId'], 'job')
        self.assertEqual(candidate['status'], 'pending')
        self.assertFalse(candidate['adoptable'])
        self.assertEqual(candidate['normalizedValue'], {})
        self.assertEqual(candidate['symbols'][0]['sourceStrokeIds'], ['#20', '#22', '#26'])
        self.assertEqual(candidate['readings'][0]['text'], '04')
