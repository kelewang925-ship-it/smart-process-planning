"""Match self-contained text candidates while leaving uncertain fields unset."""

import json
import re
from pathlib import Path


_NUMBER = r'[0-9]{1,12}(?:\.[0-9]{1,12})?'
_NUMERIC_FIELDS = {'nominalValue', 'symmetricDeviation', 'upperDeviation', 'lowerDeviation', 'value'}
_FIELDS = _NUMERIC_FIELDS | {'unit', 'parameter', 'fitDesignation', 'datumLabel'}


class RuleSet:
    def __init__(self, config):
        self.version = config['version']
        self.rules = []
        ids = set()
        for rule in config['rules']:
            rule_id = rule['ruleId']
            if rule_id in ids or type(rule['enabled']) is not bool:
                raise ValueError(f'Invalid or duplicate rule: {rule_id}')
            ids.add(rule_id)
            pattern = re.compile(rule['pattern'].replace('{number}', _NUMBER))
            if not pattern.groupindex or pattern.groupindex.keys() - _FIELDS:
                raise ValueError(f'Invalid capture fields for {rule_id}')
            if rule['enabled']:
                self.rules.append((rule, pattern))

    @classmethod
    def load(cls, path=None):
        path = path or Path(__file__).with_name('step_pmi_rules.json')
        return cls(json.loads(path.read_text(encoding='utf-8')))

    def match(self, raw_text, category):
        if len(raw_text) > 256:
            return []
        normalized = raw_text.strip().replace('−', '-')
        candidates = []
        for rule, pattern in self.rules:
            if rule['sourceCategory'] != category or not (match := pattern.fullmatch(normalized)):
                continue
            fields = {key: float(value) if key in _NUMERIC_FIELDS else value
                      for key, value in match.groupdict().items() if value is not None}
            if 'symmetricDeviation' in fields:
                deviation = fields.pop('symmetricDeviation')
                fields.update(upperDeviation=deviation, lowerDeviation=-deviation)
            if fields.get('lowerDeviation', 0) > fields.get('upperDeviation', 0):
                continue
            candidates.append({'ruleId': rule['ruleId'], 'ruleVersion': self.version, 'pmiCode': rule['pmiCode'],
                               'rawText': raw_text, 'fields': fields, 'confirmationStatus': 'pending'})
        return candidates
