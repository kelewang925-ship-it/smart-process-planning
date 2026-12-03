# PMI 识别数据接入

## 每轮数据范围

- `jobId` 为当前 CAD 作业，`revision` 为该作业内的数据修订。标注、面索引、特征和候选都使用同一组作业标识。重新解析时重新比对版本。
- 原始标注保留 `annotationId`。几何引用传 `mappingStatus`、`geometryType` 与 `faceIds`。调用引用审计时，可附本轮可用于校验的面索引。索引中缺失只说明本轮未提供该面。
- 同一个标注可以拥有多个语义候选。每次校验传一个候选的 `recognitionMethod`、`evidenceRefs`、`kind` 与 `normalizedValue`。原始文本、图形资产和人工确认记录由应用保留，证据引用需要可回溯。

## 候选规范

| 类型 | 主要字段 |
| --- | --- |
| `dimensional_size` | `dimensionType`、`unit`、公称值 `nominalValue` 或上下限。按证据保留上下偏差、数量和配合标记。 |
| `geometric_tolerance` | `toleranceType`、`value`、`unit`、`datumReferences`。复合公差框可传 `frames`，按原顺序保留各段证据。 |
| `surface_roughness` | `parameter`、`value`、`unit`。规范值单位为 `um`，原始单位文字应留在证据中。 |
| `datum` | `label`、`datumType`、`targets`。共同基准和基准目标按原始引用处理。 |

识别方法使用 `STEP_NATIVE`、`CATIA_FOLDER`、`SOURCE_TEXT`、`VECTOR_MATCH`、`OCR`、`VISION_ASSIST` 或 `MANUAL`。仅当来源证据确实存在时标明对应方法。新增类别可先保留为原始证据或未识别对象，接入业务规则后再校验。

## 合并识别代码时

识别代码将原始标注、证据引用、结构化候选和确认记录映射到以上字段。引用审计读取原始标注；候选校验读取识别输出；待核盘点读取应用形成的制造要求。保留解析器或识别模型版本以便复现。上传解析、投影与 OCR 服务能力应按合并后的真实接口契约另行注册。
