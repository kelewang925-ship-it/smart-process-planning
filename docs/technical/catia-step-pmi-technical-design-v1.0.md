# CATIA 与 STEP 三维 PMI 标注解析技术设计 V1.0

| 项目 | 内容 |
|---|---|
| 适用系统 | 智能工艺系统 / 文件解析与特征分析节点 |
| 版本 | V1.0 · 2026-12-02 |
| 文档目的 | 查明两条解析链路标注缺失原因，开发 PMI 读取、结构化、关联、展示和人工确认能力 |
| 当前状态 | CATPart、STEP/STP 均已可上传并解析几何；用户反馈 CATIA 可见大量标注，系统尚未输出标注 |
| 技术基线 | 保留现有 CATPart 解析链；STEP + OCCT XDE；现有 Java + MySQL、React + Ant Design + Vite、三维展示组件 |
| 环境约束 | 开发者电脑无 CATIA；不默认引入 CATIA 安装或商业许可证，不将生产 CAD 上传外部服务 |
| 配套规范 | 《轴类零件加工特征分类与识别规则规范 V1.0》 |

## 1. 建设目标与实施原则

在现有可用的文件解析基础上补充三维制造信息（Product Manufacturing Information，PMI）的独立解析模块，支持 CATPart 和 STEP 的统一结果。保留原始标注、结构化语义、表现几何及引用关系，建立 PMI → 原始几何面/边/顶点/基准 → 加工特征实例 → 工艺推理的证据链。

标注解析失败不等于源文件没有标注。CATIA 可见标注可能为 FTA（Functional Tolerancing & Annotation）语义标注、图形标注、捕获视图、模型参数/草图尺寸或外部工程图内容；必须先确认来源和类型，不得假设全部是 PMI。程序没有输出也可能是转换过程丢失、API 未读取、授权/版本限制、过滤或前端未展示。不得在没有检查实际代码和源模型的情况下认定问题根因。

一期目标：尺寸、尺寸公差、形位公差及基准语义的可验证解析；能发现、保存和提示未支持的标注；建立引用与人工确认流程。图形标注展示应增量实现，粗糙度、螺纹、技术说明等按源文件能力逐项验证。不能将全部类型默认承诺为 OCCT 原生支持。

## 2. 整体架构

```text
CATPart 文件                  STEP / STP 文件
     │                             │
     ├─ 现有原生读取器 ─────────────┤
     │   或原生→STEP 转换（若现有链采用）
     │                             │
     │   记录输入、输出及转换能力     │
     └────────── CAD 适配层 ────────┘
                        │
         ┌──────────────┴──────────────┐
         │                             │
      B-Rep/拓扑快照                PMI 解析
         │                      semantic / graphic
         │                       source diagnostics
         ├─ 加工特征识别               │
         ├─ GLB/面映射                 │
         └────────── 引用映射 ──────────┘
                        │
            PMI与加工特征关联、人工确认
                        │
         现有智能工艺工作流 / 工艺路线生成
```

同一模型版本共享几何快照和坐标变换。源 CAD、转换产物及原始标注不可被人工编辑覆盖。几何导入成功但 PMI 不支持时允许预览模型，同时明确显示部分成功；确认关键制造要求后方可进入相关工艺推理。不要更换已有工作流、页面、存储体系或 CATPart 解析器，除非审查证明无法满足需求并取得用户确认。

## 3. AI 首先执行：现状审查与问题定位（PMI-00）

### 3.1 必须检查的实际项目内容

1. 读取仓库 AGENTS.md、系统设计文档、CAD 专项技术文档、前后端代码与构建/部署配置。
2. 从上传 API 追踪 CATPart、STEP 两条链路：文件类型判断、解析入口、调用库/外部工具、临时转换文件、版本/授权、读文件参数、返回 DTO、数据库、前端渲染。
3. 检查 CATPart 是直接通过第三方 SDK 读取，还是转换到 STEP、BREP 或网格后读取。若经过中间文件，保存未修改转换产物并记录真实格式与协议。不要根据扩展名假定内部格式。
4. 检查 STEP 路径是 `STEPControl_Reader`、`STEPCAFControl_Reader`、Python/C++ 封装或商业 SDK。检查 XDE 文档是否被提前丢弃，GDT 模式是否打开。
5. 检查是否存在 PMI 已提取但 DTO/JSON 序列化、数据库字段、前端过滤/渲染未接入的情况。
6. 检查已实现几何面 ID、GLB 网格映射、坐标单位及修复/合并操作，避免 PMI 引用丢失。
7. 从用户提供的在 CATIA 中可见标注的真实模型选择一份复现；若暂无源文件，先使用 NIST 公共测试资源验证，不把模拟数据当实际解析结果。

输出 `PMI现状审查报告.md`，至少包含：两条真实调用链、运行库版本、授权/配置、各阶段的实体/标注统计、复现日志、根因或尚未确定项、最小修改建议。报告中的结论必须关联代码路径或实际测试证据。未拿到真实文件时不得声称已找到实际根因。

### 3.2 排查矩阵

| 观察结果 | 可能原因 | AI 下一步 |
|---|---|---|
| CATIA 可见标注，原生读取器只返回形状 | 读取器未启用 PMI 或不支持该标注类型 | 查当前 SDK 文档、版本、授权与样例，调用最小读取探针 |
| CATPart 转换后 STEP 中未发现相应 PMI | 转换参数/协议/版本/授权丢失，或原标注不是可导出的 PMI | 对比原生标注清单与转换产物，确认导出选项和能力 |
| STEP 包含语义 PMI，但 XDE 计数为 0 | GDT读取链未启用、版本不支持、文件实体表达有问题 | NIST 分析器独立检查；最小 XDE 程序；核对输入是否一致 |
| XDE 有标注但系统 JSON 为空 | 序列化/过滤/DTO遗漏 | 检查每一层数据和错误日志；补充 API 回归 |
| 只有图形 PMI | 源数据不含可机器读语义，或语义转换丢失 | 保留表现图形及引用，展示并人工确认；不伪造公差 |
| 标注已解析但关联为空 | 引用不是面、标签映射失败或几何修复改变拓扑 | 保留原始引用，支持边/点/多个对象/构造引用，建立修复前后映射 |
| JSON 已有标注但前端不可见 | 缺 PMI 渲染层、坐标/可见性/视图异常 | 独立标注列表、图形渲染与坐标检查 |
| STEP无明显实体关键词 | 可能不含 PMI，也可能表达未覆盖或扫描不完整 | 记录 unknown；用独立工具确认后再标 missing |

### 3.3 STEP 文件内容初步审计

普通文本 STEP Part 21 可检查 `HEADER/FILE_SCHEMA`、`FILE_DESCRIPTION`、单位与以下实体名称。关键词扫描仅作线索，真正计数须通过实体解析或独立工具；不能用简单正则充当完整 STEP 解析器，复杂实体、换行、转义字符、引用链均需考虑。

| 线索 | 可能关联内容 |
|---|---|
| AP242 / schema 名称 | 应用协议（不能保证存在 PMI） |
| DIMENSIONAL_SIZE / DIMENSIONAL_LOCATION | 尺寸语义 |
| PLUS_MINUS_TOLERANCE | 尺寸偏差 |
| GEOMETRIC_TOLERANCE 及其子类型 | 形位公差 |
| DATUM / DATUM_FEATURE / DATUM_TARGET | 基准、基准目标 |
| DRAUGHTING_CALLOUT | 图形标注组织 |
| ANNOTATION_OCCURRENCE / TESSELLATED_ANNOTATION_OCCURRENCE | 图形或网格表现 |
| SHAPE_ASPECT / GEOMETRIC_ITEM_SPECIFIC_USAGE 等 | 语义对象与几何项引用的线索 |

用 NIST STEP File Analyzer and Viewer 对同一份 STEP 输出 semantic/graphic PMI 报告、实体统计和引用检查。记录 SHA-256，确保不是比较不同转换版本。独立工具能发现文件实体不代表 OCCT 已支持其全部表达。

## 4. PMI 分类与表达方式

| 编码 | 标注类型 | 结构化字段（按需） | 一期处理策略 |
|---|---|---|---|
| PMI01 | 线性尺寸 | nominal、dimensionType、测量方向、点/面引用 | XDE/原生接口优先 |
| PMI02 | 直径尺寸 | nominal、diameter符号、配合带、引用 | 优先 |
| PMI03 | 半径尺寸 | nominal、半径类型、引用 | 优先 |
| PMI04 | 角度尺寸 | nominal、角度单位、两组引用 | 优先 |
| PMI05 | 尺寸上下偏差/极限尺寸 | lower/upperDeviation、limits、公差带、原始表达 | 优先，保留不对称/单侧 |
| PMI06 | 形状公差 | 直线度、平面度、圆度、圆柱度、值、区域修饰 | 优先 |
| PMI07 | 方向公差 | 平行、垂直、倾斜、基准体系 | 优先 |
| PMI08 | 位置公差 | 位置度、同轴/同心等、区域修饰、基准体系 | 优先；按源标准保留准确类型 |
| PMI09 | 跳动公差 | 圆跳动、全跳动、公差、基准体系 | 优先 |
| PMI10 | 基准 | 基准标识、基准特征、目标、顺序、修饰符 | 优先 |
| PMI11 | 表面粗糙度/纹理 | Ra/Rz等参数、值/单位、适用面、附加要求 | 按原生/STEP能力验证；图形人工回退 |
| PMI12 | 螺纹要求 | 原始规格、公称径、螺距、旋向、等级、有效长度 | 显式标注优先，不从光柱推断 |
| PMI13 | 热处理 | 原始文本、硬度、范围、适用对象 | 扩展文本解析/人工 |
| PMI14 | 表面处理 | 原始文本、处理类型/厚度、适用范围 | 扩展文本解析/人工 |
| PMI15 | 通用技术要求 | 原始文本、作用域、版本 | 扩展文本解析/人工 |
| PMI16 | 其他/未知 | 原始类型、原始表达、图形、引用、原因 | 保留，不静默删除 |

- Semantic PMI：具有机器可读的尺寸、公差、基准及引用等信息。
- Graphical PMI：文字、线条、符号、三角面等表现形式；可能与语义 PMI 相互关联，也可能独立存在。
- 同一条语义标注和图形表现应按源引用归并到一个 annotationId，同时保留两种表达；不能仅凭文本相同去重（相同直径可能属于不同面）。
- 模型名、材料、普通参数、草图驱动尺寸可作为其他设计属性，不自动当作制造要求。不存在值、不可读取值、未适用值分别表达。

## 5. STEP + OCCT XDE 技术实现

### 5.1 正确的入口

基础 `STEPControl_Reader` 读取几何的流程可保留为对照或降级，但不能作为完整 PMI 导入路径。正式优先研究 `STEPCAFControl_Reader` + XDE/XCAF 文档；启用 GD&T 读取，在同一次 Transfer 得到模型与可支持的 PMI 信息。`STEPCAFControl_Reader` 并非能读取任意 STEP 中全部标注，具体取决于版本、实体及引用表达。先核对项目实际 OCCT 版本和绑定接口；不要盲目升级造成几何、GLB 回归。

| OCCT 接口/对象 | 任务 |
|---|---|
| XCAFApp_Application / TDocStd_Document | 建立/管理 XDE 文档 |
| STEPCAFControl_Reader | 读取 STEP 并 Transfer 到 XDE |
| SetGDTMode | 启用受支持的 GD&T 读取 |
| XCAFDoc_DocumentTool::ShapeTool | 形状、标签、装配实例及位置 |
| XCAFDoc_DocumentTool::DimTolTool | 尺寸、公差、基准标签与关联 |
| XCAFDoc_Dimension / XCAFDimTolObjects_DimensionObject | 尺寸值、类型、范围/偏差、修饰和附属几何（按版本） |
| XCAFDoc_GeomTolerance / XCAFDimTolObjects_GeomToleranceObject | 形位公差对象与参数 |
| XCAFDoc_Datum / XCAFDimTolObjects_DatumObject | 基准信息 |
| XCAFDoc_DimTolTool::GetRefShapeLabel | 查询标注所引用的形状标签组 |
| DimTolTool 的基准/公差关联接口 | 获取公差与基准引用；核实对应版本签名及顺序 |
| GD&T presentation / GetGDTPresentations 等 | 读取受支持的标注表现几何（版本相关） |
| TDF_Tool::Entry / XCAFDoc_ShapeTool | 标签路径与原始拓扑关联 |

### 5.2 最小 C++ 探针示例

下面为技术验证代码骨架，实际项目若使用 Python 或其他绑定，应选取对应绑定。编译及链接按已安装版本调整；不保证代码可在所有 OCCT 版本直接编译。此示例只统计标签，不代表已经完整提取 PMI。AI 必须执行真实构建与测试，并补齐错误和资源管理。

```cpp
#include <XCAFApp_Application.hxx>
#include <TDocStd_Document.hxx>
#include <STEPCAFControl_Reader.hxx>
#include <IFSelect_ReturnStatus.hxx>
#include <XCAFDoc_DocumentTool.hxx>
#include <XCAFDoc_DimTolTool.hxx>
#include <TDF_LabelSequence.hxx>
#include <Standard_Failure.hxx>
#include <iostream>
#include <stdexcept>

void ProbeStepPmi(const std::string& filePath) {
    auto app = XCAFApp_Application::GetApplication();
    Handle(TDocStd_Document) doc;
    app->NewDocument("MDTV-XCAF", doc);
    try {
        STEPCAFControl_Reader reader;
        reader.SetGDTMode(Standard_True);
        reader.SetNameMode(Standard_True);
        reader.SetColorMode(Standard_True);
        reader.SetLayerMode(Standard_True);
        reader.SetPropsMode(Standard_True);
        reader.SetMatMode(Standard_True);
        if (reader.ReadFile(filePath.c_str()) != IFSelect_RetDone)
            throw std::runtime_error("STEP ReadFile failed");
        if (!reader.Transfer(doc))
            throw std::runtime_error("STEP XDE Transfer failed");

        auto dimTol = XCAFDoc_DocumentTool::DimTolTool(doc->Main());
        if (dimTol.IsNull())
            throw std::runtime_error("XDE DimTolTool missing");
        TDF_LabelSequence dimensions, tolerances, datums;
        dimTol->GetDimensionLabels(dimensions);
        dimTol->GetGeomToleranceLabels(tolerances);
        dimTol->GetDatumLabels(datums);
        std::cout << "dimensions=" << dimensions.Length()
                  << " geomTolerances=" << tolerances.Length()
                  << " datums=" << datums.Length() << std::endl;
        // TODO: In production, keep doc alive through geometry, PMI and mesh export.
        // TODO: Iterate labels, FindAttribute/GetObject, references and presentation.
    } catch (...) {
        app->Close(doc);
        throw;
    }
    app->Close(doc);
}
```

真实实现必须进一步：

1. 遍历三个标签序列，按对应 Attribute 的 `GetID` / `FindAttribute` 取得对象及 `GetObject()`（核对版本），提取其类型、数值、偏差、修饰符、名称、语义与呈现。
2. 对每种标注的第一、第二引用组调用该版本提供的 `GetRefShapeLabel` 重载；对于两对象尺寸保持分组及测量方向，不合并为无序面集合。
3. 提取基准体系、顺序、材料条件等修饰符；不能把引用基准 A/B/C 排成字母顺序代替原顺序。
4. 读取语义所附 presentation（若有）及独立 graphic-only 表达（若接口支持）；缺少支持时记录限制与源文件审计证据。
5. 保持同一文档中的 shape 实例与 PMI 引用，提取几何 ID、保存 mesh 映射，最后释放文档。避免先 `OneShape()` 后丢弃 XDE 信息再尝试恢复引用。
6. 记录读文件状态、转移状态、各类型成功/失败数、未映射数、单位与库版本。空结果必须附诊断，不可无条件成功。

### 5.3 STEP 导出协议与 PMI 保留

如果当前 CATPart 解析路径通过 CATIA 或第三方工具转 STEP，优先验证 AP242，若使用 CATIA V5 的 FTA 导出，常见设置路径为 `Tools → Options → General → Compatibility → STEP → Export`，检查 Application Protocol 与 3D Annotations 选项；在支持的版本/授权中选择 AP242 与 `Authorable and Graphic` 或等价语义+图形输出。不同版本界面、AP242 edition、授权和支持范围不同；应以实际配置及转换结果为准。

用户电脑没有 CATIA，所以这些设置用于厂内有授权的 CAD 导出端或已有转换服务的诊断，不是要求用户安装 CATIA。若当前转换器只输出几何，不能依靠 OCCT 恢复已丢失的标注。保留原生文件；评估原生读取能力、可保留 PMI 的转换配置、或由设计方导出带 PMI 的 AP242。商业 SDK 或转换服务的引入需单独审批和授权核实。

## 6. CATPart 原生 PMI 读取分支

不默认 CATPart 一定是经 CATIA Automation 解析；从现有代码确定实际实现，再选择对应分支。

| 现有实际方式 | AI 需要执行 |
|---|---|
| CATPart → STEP → OCCT | 保留转换后 STEP；检查实际协议与 PMI 实体；核对转换选项和授权；接入同一 XDE PMI 流程 |
| 现有独立商业 SDK 直接读 CATPart | 从当前版本 SDK 官方文档找到 PMI 枚举、类型、语义/图形、几何引用接口及许可证；用最小探针记录数量和可读字段；不凭产品宣传承诺支持 |
| 现有 CATIA Automation（远程或厂内） | 检查 FTA AnnotationSets/Annotations/Captures/UserSurfaces 等真实对象；按版本核实尺寸、公差、基准、粗糙度等接口；处理结果标注与语义标注差异 |
| 现有读取器仅返回几何/网格 | 核实是否提供扩展属性或 PMI 模块；若无，记录 unsupported，评估可替换适配器/厂内导出 AP242，不伪造标注 |

CATIA Automation 对象路径的概念示意（具体所属对象及可用接口按版本核对）：`PartDocument → Part → AnnotationSets → AnnotationSet → Annotations / Captures`，并研究 `UserSurfaces` 及拓扑引用。PyCATIA 是 COM 封装，不是独立 CATPart 二进制解析器，须运行在有相应 CATIA 环境的主机上。不能把它作为无 CATIA 电脑的直接解决方案。

要求原生适配器输出与 STEP 相同的统一 PMI 数据模型，同时保留原生类型和源 ID。若读取器提供文本但无法定位引用，输出 `unlinked`，而非按最近几何面自动确认。需要对同一零件的 CATPart 与 AP242 分别统计可解析类型和丢失项，不假定不同格式结果天然一致。

## 7. 统一数据模型与解析诊断

### 7.1 标注实例 JSON（示例，不是项目真实 Schema）

```json
{
  "annotationId": "PMI-001",
  "modelRevisionId": "MR-001",
  "annotationType": "diameter_dimension",
  "categoryCode": "PMI02",
  "representationTypes": ["semantic", "graphic"],
  "rawText": "Φ40 +0/-0.016",
  "dimension": {
    "nominalValue": 40,
    "unit": "mm",
    "upperDeviation": 0,
    "lowerDeviation": -0.016,
    "fitDesignation": null,
    "modifiers": []
  },
  "geometricTolerance": null,
  "datum": null,
  "surfaceTexture": null,
  "references": [
    {
      "role": "measured_object_1",
      "sourceRef": {"kind": "xde_label", "id": "0:1:1:3"},
      "geometryType": "face",
      "geometryIds": ["F012"],
      "mappingStatus": "exact"
    }
  ],
  "featureLinks": [{"featureId": "MF-003", "method": "source_reference", "status": "pending"}],
  "presentation": {
    "status": "not_exported",
    "assetId": null,
    "coordinateSystemId": "CS-MODEL",
    "captureIds": []
  },
  "source": {
    "format": "STEP",
    "protocol": "AP242",
    "adapterId": "step-xde",
    "sourceAnnotationId": "example-label",
    "rawType": "example-diameter"
  },
  "parseStatus": "parsed",
  "mappingStatus": "exact",
  "confirmationStatus": "pending",
  "issues": [],
  "revision": 1
}
```

此示例中的标注、公差与 ID 都是模拟值，并非来自用户的真实文件。`rawText` 若不是源文本而是从语义构造，须另用 `displayText` 并注明来源。上述 `presentation.status=not_exported` 指尚未输出渲染资产，而非图形不存在。真实结构需适配现有 DTO/JSON/数据库。

### 7.2 形位公差及基准引用

```json
{
  "type": "position",
  "value": 0.02,
  "unit": "mm",
  "zoneShape": "diametrical",
  "modifiers": ["maximum_material_requirement"],
  "datumSystem": [
    {"order": 1, "datumAnnotationId": "PMI-A", "label": "A", "modifiers": []},
    {"order": 2, "datumAnnotationId": "PMI-B", "label": "B", "modifiers": []}
  ],
  "rawFrame": null
}
```

应扩展复合公差框、共用基准、多目标及多个公差段，不得因简化模板而丢失原始表达。单位转换要保留原值/原单位；粗糙度常用 μm，不能沿用几何 mm 默认值；角度可能为弧度或度。公差区修饰符与基准修饰符必须区分。0 是有效偏差，不使用 truthy/falsy 过滤。

### 7.3 分层状态和来源

| 维度 | 状态 | 含义 |
|---|---|---|
| 文件级 presence | present / absent_confirmed / unknown | 独立证据确认存在/不存在/无法确认 |
| 解析 parseStatus | parsed / partial / graphic_only / unsupported / failed / unknown | 标注可读性，不与几何成功混淆 |
| 关联 mappingStatus | exact / candidate / unlinked / not_applicable / ambiguous | 引用与几何关联可靠性 |
| 确认 confirmationStatus | pending / confirmed / corrected / rejected | 人工审核状态 |
| 来源 sourceKind | semantic / graphical / manual / derived_display | 结构化值或文本来源 |
| 图形表现 | available / not_exported / unavailable / unsupported | 是否有可用渲染资产 |

`missing` 可作为 UI 层某项制造信息缺失状态，但不能将解析失败标成已确认源文件无标注。人工新增记录 `manual`、操作者、时间、依据、修订；原始 PMI 不可覆盖，用户修正以新 revision/override 保存。无法读取的未知值用 null 并附原因，不填0、不编造。

### 7.4 每次解析报告（建议字段）

```json
{
  "modelRevisionId": "MR-001",
  "inputFormat": "CATPart",
  "parserVersion": "actual-version-at-runtime",
  "conversion": {"used": true, "targetFormat": "STEP", "protocol": "AP242", "artifactHash": null, "pmiRetention": "unknown"},
  "geometryStatus": "success",
  "pmiStatus": "partial",
  "sourcePresence": "unknown",
  "counts": {"dimensions": 0, "geometricTolerances": 0, "datums": 0, "graphicOnly": 0, "linked": 0, "unlinked": 0},
  "issues": [{"code": "PMI_ZERO_RESULT_UNVERIFIED", "message": "暂未读取到标注，需检查源文件及转换器"}]
}
```

计数按去重后的标注实例和不同表现分别统计，未知来源计数应为 null 或另记未检查，不要用 0 冒充已检查。保存每阶段数量、日志、版本、源文件及中间产物哈希。模型文件及原始标注不得在日志中无控制地外发。

## 8. PMI → 几何 → 加工特征关联

### 8.1 确定性优先

1. 通过原生 SDK 形状引用或 XDE 标签读取原始几何对象，获取实际 TopoDS_Shape（或现有适配器等效对象），对照本次导入的原始拓扑索引。保留实例位置、标签路径、源实体引用和模型版本。
2. 将 face/edge/vertex/shape/shape group、构造几何、基准轴或目标等不同引用类型保留。若只能定位整个零件，关联作用域为 part，不强行映射单一面。
3. 用同一模型版本的 FaceId/EdgeId 与加工特征实例 primary/reference/transition 面集合关联。保持多个引用组、共享面和一对多/多对多关系。长度尺寸、对边距、形位公差可涉及多个特征或基准，不应简化为一个 featureId。
4. 只有准确源引用且语义与几何一致，才可自动生成确定性关联；记录来源及核验结果。直径标注 40 与几何 39.8 不自动覆盖，保留 CAD 设计尺寸和 PMI 名义尺寸差异并告警（比较容差是计算容差，不是制造公差）。
5. 若经过修复、同域合并、坐标变换、重新导入，维护原始拓扑到处理后拓扑的映射。不要以遍历顺序或 GLB 三角形索引作为跨版本 ID。模型修订后重新映射并标记旧引用需确认。

### 8.2 无源引用时的候选关联

仅辅助候选：基于标注锚点、引线端点、投影位置、标注类型、尺寸一致性、法向和几何关系过滤候选。必须标 `candidate` 或 `ambiguous`，给出证据和其他可能对象，用户选择后保存人工确认。不根据最近距离或 AI 推理自动确认。图形 OCR/视觉识别只能作为候选文本和符号辅助，不能代替原始语义、真实几何和人工复核，尤其注意 Ø/R、正负号、基准框、材料条件符号、μm/mm 等。

### 8.3 与加工特征库结合

加工特征库继续作为可编辑 JSON 定义库，不将每个零件 PMI 填入全局库。任务级加工特征实例只保存 annotationIds、引用关联及已确认的制造要求视图；以 PMI 独立实体为来源。人工修改 PMI 后重新计算特征的要求视图并保留历史。通用技术要求可作用于 part、区域或未单独标注特征，须保留适用范围和优先级，不自动覆盖明确局部要求。

## 9. Three.js 三维标注展示设计

保持现有 React/Ant Design 工作台及 GLB 实体显示，采用独立 PMI layer，不能假设标准 glTF 会自动携带可解释的工程标注。

| 渲染层 | 内容 |
|---|---|
| ModelLayer | 既有 GLB 模型与面ID映射 |
| EdgeLayer | 边线及几何轮廓 |
| FeatureLayer | 加工特征高亮及多面选择 |
| PmiGraphicLayer | 从解析器导出的表现曲线、线段、三角面、引线及视图（若可读取） |
| PmiSemanticLayer | 从明确语义重建的尺寸、公差符号和标签；标明系统生成，不冒充原始图形 |
| DatumLayer | 基准面、轴、目标等 |
| SelectionLayer | 模型拾取与标注、特征列表双向定位 |

建议先实现标注列表、语义字段和关联面高亮，随后再实现三维表现层。用 Three.js Line/LineSegments、Mesh、Sprite、CSS2DRenderer 等现有能力；工程标注需要字体与 GD&T 符号可读性、缩放、遮挡、坐标变换和视图选择。若标注有原始捕获视图，保存相机、标注平面、可见性和坐标约定；无法恢复视图时仍提供列表。原始图形与重建语义分层可独立切换，不重复绘制相同标注。

渲染资产推荐 `pmi-presentation.json` + 独立几何资产或现有 GLB 扩展方案。包含 annotationId、line/mesh 数据引用、anchor、leader、text（仅真实可得时）、plane、capture、worldFromSource 变换。原始几何采用精确 CAD 数据计算，渲染网格仅用于显示，不用鼠标三角面估算尺寸来冒充标注。

UI 必须支持：标注数量及分类、解析状态和来源、标注搜索、显示/隐藏、点击 PMI 高亮关联面和特征、点击面反查标注、多面人工关联、补充/纠正、显示未支持及未关联清单、查看原始/人工版本。若存在 PMI 丢失或无法验证，显示明确提示并进入人工确认，而非显示「无标注」。

## 10. 后端与任务集成

现有 Java 服务继续负责上传、任务、权限、数据持久化、人工审核。CAD 服务负责读取原始文件、几何与 PMI 导出。统一适配器输出 `geometrySnapshot + annotations + presentationAssets + diagnostics + mapping`，可采用现有接口字段的兼容扩展。

以下是建议业务能力，不强制新增同名路由/表；AI 先核实现有实现：

| 能力 | 请求/结果概要 |
|---|---|
| 查询解析报告 | taskId/modelRevisionId → 解析链、状态、数量、警告 |
| 查询标注列表及详情 | 模型版本、类型、状态过滤 → 语义、图形、源引用 |
| 查询几何/特征关联 | annotationId 或 faceId/featureId → 关联与证据 |
| 更新人工关联 | annotationId、revision、geometryIds、role、reason → 新修订 |
| 人工补充制造信息 | taskId、类型、值、单位、作用域、依据 → manual PMI |
| 确认与重跑 | 版本检查、审核记录、解析器版本、差异 → 保留人工确认，不覆盖历史 |

持久化建议以现有模型/任务 ID 为主键关联；可使用现有 MySQL JSON 字段或关系表（按现有设计审查后决定）。至少可查询模型版本、标注ID、类型、关联面/特征、解析状态、来源及修订。需要事务、并发控制、授权检查、审计、可重跑幂等；大图形资产放现有文件存储，不放巨大 JSON 响应。

## 11. AI 下一阶段可执行开发计划

下面是 AI/Codex 应遵循的开发任务，不是已完成能力。每一阶段提交代码、测试、变更文件列表、实际输出和限制，再进入下一阶段。未验证的标注类型不得标成支持。

| 任务 | 优先级 | AI 实施内容 | 验收证据 |
|---|---|---|---|
| PMI-00 | P0 | 审查真实项目、两条链路、库版本、标注源、复现；查明转换或读取/序列化丢失阶段 | 审查报告、可复现日志、样本哈希、根因或未确定项 |
| PMI-01 | P0 | 获取 NIST 已知 PMI STEP/CATIA 测试文件，安装/使用独立分析器，建立真实标注清单与基准 | 原始样本、SFA结果、预期语义/图形/引用清单 |
| PMI-02 | P0 | STEP XDE最小探针：启用GDT、Transfer、读取尺寸/形位/基准标签，编译运行 | 至少一份有 PMI 样本非零计数；与独立工具比对并记录差异 |
| PMI-03 | P0 | 实现 STEP 语义提取与类型/单位/修饰符转换；序列化诊断；不支持项保留 | 尺寸、公差、基准字段逐项测试；0值、负偏差、度/弧度、μm等验证 |
| PMI-04 | P0 | 根据实际 CATPart 链启用/探测原生 PMI 或保留 PMI 的 STEP 转换；无支持时给出可靠降级 | 原生/转换能力矩阵、对照报告、失败状态；不得引入无授权依赖 |
| PMI-05 | P0 | 统一 PMI 数据结构，原始形状引用映射、坐标/单位及特征关联 | 多面、双对象、基准、共享面、修复前后映射测试；可追溯引用 |
| PMI-06 | P0 | 接入现有后端持久化、状态、权限、人工确认、重跑保留人工值 | API/数据库回归、未关联与缺失明确展示、审核记录 |
| PMI-07 | P0 | 前端列表、详情、关联高亮、人工补充与审核入口 | 可点击真实 PMI 定位模型面，未解析项可处理 |
| PMI-08 | P1 | 图形 PMI 提取与表现资产；Three.js独立层、捕获视图；语义重建区别原始 | 支持样本的线/符号/位置核对，图形-only不丢失，未支持提示 |
| PMI-09 | P1 | 粗糙度、螺纹、技术要求等按实际源类型扩展，图形辅助识别候选 | 每类支持矩阵、正负例、人工审核、原始表达保留 |
| PMI-10 | P0（上线前） | CATPart/STEP同源比对、真实样本、性能、失败、离线/内网及原有解析回归 | 完整测试报告、已知限制、交付说明和回滚方案 |

其中 PMI-00、01、02 可与加工特征识别 AFR-01 并行；在拓扑映射方案确定前不要完成不可逆的几何合并。PMI-04 如果现有 CATPart 解析库不具备标注能力，应先报告证据、成本与备选方案，继续推进 STEP 路径及人工补充，不虚构 CATPart 解析成功，也不阻塞可独立完成的工作。

## 12. 测试用例及验收标准

之前生成的 5 个活塞杆 STEP 几何模型没有实际 PMI，作为几何回归和无标注负例使用。PMI 正例使用 NIST 公共模型/实际厂内获准文件。

| 测试编号 | 输入或场景 | 预期 |
|---|---|---|
| TC01 | 已知语义 PMI 的 AP242 | 读取支持的尺寸、公差、基准；与基准逐项对比 |
| TC02 | 图形-only STEP | 保留图形或可证明存在的未支持信息；不填造语义值 |
| TC03 | 语义+图形同一标注 | 一条语义实例和关联表现，不重复计数 |
| TC04 | 无标注 STEP（已确认） | absent_confirmed，不虚构标注；几何解析可继续 |
| TC05 | AP242 但无 PMI、AP203/AP214 等 | 协议与 PMI 存在性独立，不凭协议自动判定 |
| TC06 | CATPart 有标注，转换文件丢标注 | 诊断转换阶段丢失或不支持；保留原始文件 |
| TC07 | 0上偏差、负下偏差、角度单位、粗糙度单位 | 保留准确值和单位；未知字段不变成0 |
| TC08 | 多基准、基准目标、复杂公差框 | 保留顺序、修饰符、原始表达；不支持项提示 |
| TC09 | 两个面的距离、同尺寸不同面、共享面 | 保持引用分组，不按文本去重或最近面误关联 |
| TC10 | 原始面分割/合并、坐标旋转、装配实例位置 | 映射可追溯，显示位置正确；不能映射则待确认 |
| TC11 | 图形显示、文本遮挡、捕获视图 | 正常切换；语义重建不冒充原始；标注列表兜底 |
| TC12 | 人工修改、重跑、文件版本变更 | 保留确认历史；旧引用冲突提示，不静默覆盖 |
| TC13 | 库不支持、读取失败、文件损坏、超时 | 真实错误与部分成功状态；原几何功能不回归 |
| TC14 | 真实厂内轴类模型 3–5 件 | 与设计/工艺人员确认的 PMI 清单逐项核验；记录未支持 |

指标：支持范围内按语义标注实例统计提取 precision/recall；按实际标注逐项核查类型、名义值、上下偏差、单位、修饰符、基准顺序、引用对象；单独统计图形读取率、精确映射率、候选/未关联比例和解析时间。不能用原始 STEP 实体数量直接作为 PMI 标注条数，也不把未支持项排除后宣称全文件识别率100%。对不支持/未知类别的统计分母应单独公开。

首轮目标：所有已声明支持的固定测试样本有实际预期和测试结果，字段/引用验证通过，未支持项明示且可人工处理；真实样本的目标准确率待基线完成后由项目负责人确认。下列问题不得通过验收：伪造公差、错误自动关联、把未知标注当不存在、人工数据被重跑覆盖、原始引用不可追溯、因新增 PMI 导致既有文件上传/几何/GLB 失效。

## 13. 对 AI 智能体的约束与交付物

AI 负责开发、日志排查、测试、文档维护和工艺语义辅助，不代替 CAD 内核计算或原始 PMI 读取。智能体只能使用已验证的几何结果、已读语义、明确知识库和用户确认的输入；对缺失、未支持及冲突项明确提示，不编造 h6、Ra、材料、热处理等设计要求。原始文本可辅助提取候选但必须可回溯、需确认。没有真实证据不得用模拟 PMI 来演示为真实解析成功。

最终交付应包含：实际代码及构建说明；现有接口和数据结构的兼容扩展；原生/STEP PMI 类型支持矩阵；真实源文件与独立分析器对照报告；单元和集成测试、真实零件测试；UI 操作说明；失败处理、性能、限制、依赖及授权说明；回滚方案。禁止为了测试而修改生产原文件、绕过权限或将内网数据发送给外部转换/OCR服务。

## 14. 推荐测试工具与技术参考

- OCCT STEP 用户指南（官方源码文档）：https://github.com/Open-Cascade-SAS/OCCT/blob/master/dox/user_guides/step/step.md
- OCCT XDE 用户指南（官方项目 Wiki）：https://github.com/Open-Cascade-SAS/OCCT/wiki/xde
- OCCT STEPCAFControl_Reader 源码接口：https://github.com/Open-Cascade-SAS/OCCT/blob/master/src/DataExchange/TKDESTEP/STEPCAFControl/STEPCAFControl_Reader.hxx
- OCCT 官方 API/版本文档入口：https://dev.opencascade.org/doc/overview/html/ （核对项目实际版本的签名）
- CATIA V5 帮助文档镜像，FTA STEP 导入/导出：https://catia-v5-help.anarkia333data.center/online/fdtug_C2/fdtugrfStepImportExport.htm
- CATIA V5 帮助文档镜像，Authorable and Graphic 设置：https://catia-v5-help.anarkia333data.center/online/bascuitf_C2/bascuitf0104.htm （与实际授权/版本核对）
- PyCATIA FTA AnnotationSets 文档：https://pycatia.readthedocs.io/en/0.9.4/api/pycatia/cat_tps_interfaces/annotation_sets.html （COM 依赖 CATIA，不是独立解析工具）
- NIST STEP File Analyzer and Viewer：https://www.nist.gov/services-resources/software/step-file-analyzer-and-viewer
- NIST PMI CAD/STEP 标准测试文件及报告：https://www.nist.gov/ctl/smart-connected-systems-division/smart-connected-manufacturing-systems-group/mbe-pmi-0
- NIST PMI 测试模型标注浏览：https://pages.nist.gov/CAD-PMI-Testing/models.html
- MBx-IF CAD、STEP及孔类测试资源：https://www.mbx-if.org/home/cax/resources/

**当前待确认事项**：真实 CATPart 读取库/转换器、OCCT 版本、实际带标注源文件、原生导出协议、PMI 标注种类和已有面映射均尚未提供。本文已明确技术路线及开发验收任务，但没有实际运行用户项目，也未查明标注缺失的具体根因。应以 PMI-00 的代码审查和真实样本检测结果决定最终实现。
