import unittest

from step_pmi_rules import RuleSet


class StepPmiRuleTests(unittest.TestCase):
    def setUp(self):
        self.rules = RuleSet.load()

    def test_transcription_from_a092_dimension_keeps_deviations_without_inventing_unit(self):
        result = self.rules.match('15 ± 0.1', 'general dimension')[0]
        self.assertEqual(result['fields'], {'nominalValue': 15, 'upperDeviation': 0.1, 'lowerDeviation': -0.1})
        self.assertEqual(result['confirmationStatus'], 'pending')

    def test_fit_case_and_zero_upper_deviation(self):
        for fit in ('h6', 'H6'):
            self.assertEqual(self.rules.match(f'Φ40 {fit}', 'general dimension')[0]['fields'],
                             {'nominalValue': 40, 'fitDesignation': fit})
        self.assertEqual(self.rules.match('50 +0/−0.1 mm', 'general dimension')[0]['fields'],
                         {'nominalValue': 50, 'upperDeviation': 0, 'lowerDeviation': -0.1, 'unit': 'mm'})
        self.assertEqual(self.rules.match('50 +0/-0.1 mm extra', 'general dimension'), [])

    def test_linear_fit_read_from_a092_groove_width(self):
        candidate, = self.rules.match('4.2H12', 'general dimension')
        self.assertEqual(candidate['pmiCode'], 'PMI01')
        self.assertEqual(candidate['fields'], {'nominalValue': 4.2, 'fitDesignation': 'H12'})

    def test_transcription_from_a092_roughness_keeps_unknown_fields(self):
        self.assertEqual(self.rules.match('1.6', 'general dimension'), [])
        self.assertEqual(self.rules.match('1.6', 'surface roughness')[0]['fields'], {'value': 1.6})
        self.assertEqual(self.rules.match('Rz 6.3 μm', 'surface roughness')[0]['fields'],
                         {'parameter': 'Rz', 'value': 6.3, 'unit': 'μm'})

    def test_roughness_ocr_does_not_promote_a_dropped_decimal_to_an_integer(self):
        self.assertEqual(self.rules.match('04', 'surface roughness'), [])
        self.assertEqual(self.rules.match('0.4', 'surface roughness')[0]['fields'], {'value': 0.4})
        self.assertEqual(self.rules.match('4', 'surface roughness')[0]['fields'], {'value': 4})

    def test_rule_flags_and_unknown_capture_names_are_validated(self):
        rule = {'ruleId': 'roughness-example', 'enabled': False, 'pmiCode': 'PMI11',
                'sourceCategory': 'surface roughness', 'pattern': r'(?P<value>{number})'}
        self.assertEqual(RuleSet({'version': 'test', 'rules': [rule]}).match('1.6', 'surface roughness'), [])
        rule['pattern'] = r'(?P<unknown>{number})'
        with self.assertRaises(ValueError):
            RuleSet({'version': 'test', 'rules': [rule]})

    def test_runout_does_not_invent_unit_or_datum(self):
        self.assertEqual(self.rules.match('0.05 A', 'circular runout')[0]['fields'], {'value': 0.05, 'datumLabel': 'A'})
        self.assertEqual(self.rules.match('0.05', 'circular runout')[0]['fields'], {'value': 0.05})
