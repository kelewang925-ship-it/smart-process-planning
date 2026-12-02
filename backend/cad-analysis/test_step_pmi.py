import json
import shutil
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from analyze import analyze, single_solid
from step_pmi import read_step
from step_tolerance_values import recover_tolerance_values


class StepPmiTests(unittest.TestCase):
    root = Path(__file__).resolve().parents[2]
    nist = root / 'NIST-PMI-STEP-Files' / 'NIST-PMI-STEP-Files'

    def analyze_step(self, source):
        if not source.is_file():
            self.skipTest(f'Sample unavailable: {source.name}')
        with TemporaryDirectory() as work:
            directory = Path(work)
            shutil.copyfile(source, directory / 'input.step')
            analyze(directory, 'STEP')
            self.assertTrue((directory / 'model.glb').is_file())
            return json.loads((directory / 'result.json').read_text(encoding='utf-8'))

    def test_nist_semantics_and_exact_face_references(self):
        result = self.analyze_step(self.nist / 'nist_ctc_01_asme1_ap242-e1.stp')
        pmi = result['pmi']
        self.assertEqual(pmi['sourcePresence'], 'present')
        kinds = {item['annotationType'] for item in pmi['annotations']}
        self.assertTrue({'dimension', 'geometric_tolerance', 'datum'} <= kinds)
        face_ids = {face['id'] for face in result['geometry']}
        linked = {face for item in pmi['annotations'] for ref in item['references'] for face in ref['faceIds']}
        self.assertTrue(linked)
        self.assertTrue(linked <= face_ids)
        self.assertTrue(any(item.get('geometricTolerance', {}).get('datumSystem') for item in pmi['annotations']))
        tolerances = {item['semanticName']: item['geometricTolerance'] for item in pmi['annotations']
                      if 'geometricTolerance' in item}
        self.assertAlmostEqual(tolerances['Flatness.1']['value'], 0.2)
        self.assertAlmostEqual(tolerances['Perpendicularity.1']['value'], 1.5)
        self.assertTrue(any(item.get('dimension', {}).get('nominalValue') is not None for item in pmi['annotations']))
        dimensions = [item['dimension'] for item in pmi['annotations'] if 'dimension' in item]
        self.assertTrue(any(item['unit'] == 'deg' and item['nominalValue'] == 60 for item in dimensions))
        self.assertTrue(any(item['nominalValue'] == 35 and item.get('lowerDeviation') == -0.2
                            and item.get('upperDeviation') == 0 for item in dimensions))
        self.assertTrue(any(item.get('lowerLimit') == 34.8 and item.get('upperLimit') == 35.2 for item in dimensions))
        self.assertTrue(any('AP242' in string for string in pmi['stepSchemas']))

    def test_nist_graphic_only_never_invents_dimension_values(self):
        result = self.analyze_step(self.nist / 'AP203 with PMI' / 'nist_ctc_01_asme1_ap203.stp')
        pmi = result['pmi']
        self.assertEqual(pmi['sourcePresence'], 'present')
        self.assertIn(pmi['status'], ('graphic_only', 'partial'))
        self.assertFalse(any('dimension' in item for item in pmi['annotations']))

    def test_geometry_only_has_no_pmi_values(self):
        result = self.analyze_step(self.root / '零件解析文件' / 'A066Z-107.catia-recognition' / 'viewable.derived.stp')
        self.assertEqual(len(result['geometry']), 45)
        self.assertEqual(result['pmi']['sourcePresence'], 'unknown')
        self.assertEqual(result['pmi']['annotations'], [])

    def test_a092_production_file_recovers_original_graphic_pmi(self):
        source = self.root / '零件解析文件' / 'A092-0003.catia-recognition' / 'A092-0003huosaigan.stp'
        result = self.analyze_step(source)
        pmi = result['pmi']
        self.assertEqual(len(result['geometry']), 213)
        self.assertEqual(pmi['sourcePresence'], 'present')
        self.assertEqual(pmi['counts']['graphic'], 38)
        self.assertTrue(all(item['parseStatus'] == 'graphic_only' for item in pmi['annotations']))
        self.assertTrue(all('dimension' not in item for item in pmi['annotations']))
        self.assertTrue(all(item['presentation']['status'] == 'available' for item in pmi['annotations']))
        self.assertEqual(sum(len(item['presentation']['polylines']) for item in pmi['annotations']), 633)
        self.assertEqual(sum(len(item['references']) for item in pmi['annotations']), 83)
        first = next(item for item in pmi['annotations'] if item['source']['sourceAnnotationId'] == '#11447')
        self.assertEqual({ref['sourceRef']['id'] for ref in first['references']}, {'#564', '#1046'})
        self.assertTrue(all(ref['mappingStatus'] == 'exact' and len(ref['faceIds']) == 1 for ref in first['references']))
        self.assertTrue({ref['faceIds'][0] for ref in first['references']} <= {face['id'] for face in result['geometry']})

    def test_a119_edge_references_retain_adjacent_model_faces(self):
        source = self.root / '零件解析文件' / 'A119Z-0009.catia-recognition' / 'A119Z-0009.stp'
        if not source.is_file():
            self.skipTest(f'Sample unavailable: {source.name}')
        _, pmi = read_step(source, single_solid)
        edges = [ref for item in pmi['annotations'] for ref in item['references'] if ref['geometryType'] == 'edge']
        self.assertEqual(len(edges), 8)
        self.assertTrue(all(ref['mappingStatus'] == 'exact' and len(ref['faceIds']) == 2 for ref in edges))

    def test_source_tolerance_recovery_requires_unique_name_and_type(self):
        with TemporaryDirectory() as work:
            source = Path(work) / 'tolerance.stp'
            source.write_bytes(b"""ISO-10303-21; DATA;
#11=(GEOMETRIC_TOLERANCE('flat;ness','it''s a test', #20, #30) FLATNESS_TOLERANCE());
#12=POSITION_TOLERANCE('duplicate','',#21,#30);
#13=POSITION_TOLERANCE('duplicate','',#21,#30);
#14=PARALLELISM_TOLERANCE('wrong type','',#21,#30);
#20=(LENGTH_MEASURE_WITH_UNIT() MEASURE_WITH_UNIT(LENGTH_MEASURE(0.),#40));
#21=LENGTH_MEASURE_WITH_UNIT(LENGTH_MEASURE(0.035),#40);
#40=(LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.CENTI.,.METRE.));
ENDSEC; END-ISO-10303-21;""")
            result = recover_tolerance_values(source, {'flat;ness': 'Flatness', 'duplicate': 'Position',
                                                        'wrong type': 'Perpendicularity'})
            self.assertEqual(set(result), {'flat;ness'})
            self.assertEqual(result['flat;ness']['value'], 0)
            self.assertEqual(result['flat;ness']['sourceUnit'], 'cm')
