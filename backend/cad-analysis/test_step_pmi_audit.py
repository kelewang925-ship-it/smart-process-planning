import unittest
from pathlib import Path

from step_pmi_audit import audit_step


class StepPmiAuditTests(unittest.TestCase):
    def test_ap203_export_retains_category_but_has_no_annotation_text(self):
        root = Path(__file__).resolve().parents[2]
        source = root / '零件解析文件/A092-0003.catia-recognition/A092-0003huosaigan.stp'
        audit = audit_step(source.read_bytes(), selected_ids={'#14365'})
        self.assertIn('10303 403 2', audit['stepSchemas'][0]['decoded'])
        self.assertEqual(audit['entityCounts']['ANNOTATION_OCCURRENCE'], 38)
        self.assertNotIn('DIMENSIONAL_SIZE', audit['entityCounts'])
        self.assertEqual(audit['textEvidence'], [])
        occurrence = audit['selectedEntities']['#14365']
        self.assertEqual(occurrence['STYLED_ITEM']['referenceIds'], ['#14364', '#14362'])
        self.assertEqual(occurrence['REPRESENTATION_ITEM']['strings'][0]['decoded'], '粗糙度.2')

    def test_only_literal_payload_is_text_and_reference_cycles_terminate(self):
        audit = audit_step(rb"""ISO-10303-21; DATA;
#1=DRAUGHTING_CALLOUT('a label; only',(#2,#1));
#2=(ANNOTATION_TEXT_OCCURRENCE() REPRESENTATION_ITEM('other label')
    STYLED_ITEM((#8),#3));
#3=TEXT_LITERAL('identifier','Ra 0.8 ''finish'' \X2\03BC\X0\m',#4,.RIGHT.,#5);
#6=TEXT_LITERAL('unbound','\X4\0001F600\X0\',#4,.RIGHT.,#5);
ENDSEC; END-ISO-10303-21;""")
        texts = {item['sourceEntityId']: item for item in audit['textEvidence']}
        self.assertEqual(texts['#3']['text']['decoded'], "Ra 0.8 'finish' μm")
        self.assertIn('\\X2\\03BC\\X0\\', texts['#3']['text']['raw'])
        self.assertEqual(texts['#3']['referencePaths'], [['#1', '#2', '#3']])
        self.assertEqual(texts['#6']['text']['decoded'], '😀')
        self.assertEqual(texts['#6']['referencePaths'], [])
