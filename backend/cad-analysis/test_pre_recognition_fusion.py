import json
import shutil
from pathlib import Path

import pytest

from analyze import analyze


@pytest.mark.parametrize('enable_fusion', [True, False])
def test_recognition_uses_only_hints_from_the_current_geometry_provider(tmp_path, enable_fusion):
    source = (Path(__file__).resolve().parents[2] / '零件解析文件'
              / 'A066Z-107.catia-recognition' / 'viewable.derived.stp')
    shutil.copyfile(source, tmp_path / 'input.step')
    hints = {'schemaVersion': '1.0', 'hints': [{'id': 'trusted'}], 'policy': {}}
    (tmp_path / 'native-design-hints.json').write_text(json.dumps({
        **hints, 'hints': [{'id': 'stale'}],
    }), encoding='utf-8')
    calls = []

    def provider(directory, registry):
        assert directory == tmp_path
        assert json.loads((directory / 'geometry-context.json').read_bytes()) == registry
        assert not (directory / 'result.json').exists()
        calls.append('fused')
        return hints, {'status': 'VERIFIED'}

    def recognize(context, step_hash, legacy):
        assert calls == (['fused'] if enable_fusion else [])
        assert context.snapshot().get('nativeDesignHints') == (hints if enable_fusion else None)
        calls.append('recognized')

    analyze(tmp_path, 'STEP', recognition_trial=recognize, fusion_provider=provider if enable_fusion else None)
    assert calls == (['fused', 'recognized'] if enable_fusion else ['recognized'])
    result = json.loads((tmp_path / 'result.json').read_bytes())
    assert result.get('nativeFusion') == ({'status': 'VERIFIED'} if enable_fusion else None)
