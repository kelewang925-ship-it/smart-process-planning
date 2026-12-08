"""PMI 制造语义规范化（S3.3）。

对外只暴露三个入口：
- `build_entities` / `summarize`：原始 PMI → 规范化实体与汇总；
- `rules`：分类规则（尺寸类型、单位、公差表示、GD&T 基准适用性、粗糙度）。
"""

from .builder import build_entities, summarize
from . import rules

__all__ = ["build_entities", "summarize", "rules"]
