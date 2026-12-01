# 智能工艺系统 — CAD 文件解析、加工特征识别与三维模型展示技术设计方案

> 文档编号：CAD-TECH-001 | 版本：V1.0 | 日期：2026-12-01 | 状态：技术路线已确定，详细设计及 POC 待验证  
> 建议存放位置：`docs/technical/CAD-STEP-OCCT-technical-design.md`  
> 使用对象：项目负责人、AI 开发智能体、前后端开发人员、工艺验证人员

## 1. 建设背景与范围

本模块是智能工艺任务工作流的首个节点（文件解析与特征分析）。目标是将设计人员提供的 STEP 模型转化为可分析的几何数据、可交互的三维模型及可供工艺推理使用的结构化特征数据。用户在同一个工作流页面内检查识别结果、选择模型几何面、补充缺失特征和技术要求，确认后进入工艺路线生成。

### 1.1 已确认的需求

- CAD 解析技术路线：STEP + Open CASCADE Technology（OCCT）。
- 无法自动获取的标注信息、漏识别的加工特征允许用户人工补充；不得通过大模型虚构。
- 三维模型须集成到现有 Web 项目中，与加工特征列表实现双向联动。
- 现有项目技术栈：React + JavaScript + Ant Design + Vite；Java 后端、MySQL 数据库。
- 后续主要开发工作交给 AI，项目负责人进行实际验证及调整。

### 1.2 本方案建议的实现决策（待 POC 验证）

- 前端使用 Three.js 原生 API，GLB（glTF 2.0 二进制形式）作为展示格式。
- CAD 服务采用 C++ + OCCT，作为 Java 后端管理的独立进程/服务；推荐 CMake 管理构建。允许 POC 先通过 CLI 验证，再封装 HTTP 服务。
- 首期输入限定为单零件实体 STEP（`.step` / `.stp`），优先 AP242，同时兼容可正常导入的 AP203/AP214。装配体、多实体及曲面件需明确报告支持状态，避免静默丢弃。
- CATIA 原生文件不属于首期输入格式；由设计人员先使用 CATIA 导出 STEP。后期如需自动转换，另立专项。
- CATPart 直传的补充方案将转换放在 STEP 导入前，直传与直接上传 STEP 共用本方案的后续流程。 [CATIA 解析模块技术设计](CAD-CATIA-technical-design-v0.1.md)
- 优先基于 OCCT 自研可解释的识别规则；Analysis Situs 开源核心可作为验证或可选复用项，不默认依赖商业扩展。
- 首期实现基础三维查看、按 CAD 面选择、高亮、特征补充；剖切、测量等作为后续增量功能。

### 1.3 非建设范围

不在本模块内完成 CAD 建模编辑、CATIA 原生解析、数控刀路生成、仿真、自动签发工艺文件。几何特征不是最终加工工序，不应根据形状直接确定制造方法。首期不承诺覆盖所有复杂航空零件的自动特征识别。

## 2. 系统总体架构

```text
CATIA -> 人工导出 STEP (优先 AP242)
                    |
            React / Ant Design
                    |
            Java 业务后端 (HTTP)
                    |
              CAD 解析服务 (C++ / OCCT)
                    |
         STEPCAFControl_Reader / XDE
                    |
              精确 B-Rep 模型
         ___________|_____________
        |           |             |
   几何拓扑提取   特征识别       三角网格化
        |           |             |
  geometry.json  features.json  model.glb + face-map.json
        |           |             |
        +------ Java / 存储 ------+
                    |
      AI 特征分析 + Three.js 三维查看
                    |
       人工补充 / 校验 / 确认 / 快照
                    |
              工艺路线生成节点
```

| 层级 | 技术/组件 | 职责 |
|---|---|---|
| 浏览器 | React、Ant Design、Three.js | 上传、三维展示、特征选择与编辑、状态反馈 |
| Java 业务层 | Java；建议 Spring Boot | 权限、任务状态、文件管理、异步调度、数据校验、版本及审核 |
| CAD 服务 | C++、OCCT、CMake | STEP 导入、精确几何计算、拓扑、规则识别、网格及映射输出 |
| 智能体 | 大模型 + 工具调用 | 查询结构化数据、理解制造语义、提示缺失信息，不替代几何计算 |
| 持久化 | MySQL + 内网文件存储 | 元数据、特征、审核记录；原文件、网格、解析结果独立存储 |

Java 业务服务是唯一面向前端的业务入口。CAD 服务不直接暴露给用户，不持有业务账号数据库凭据。模型处理耗时应通过异步任务处理，不阻塞上传请求。内网部署下依赖、模型文件和 Web 静态资产均从内网获取，不依赖外部 CDN。

## 3. 文件导入与解析

### 3.1 上传与预处理

1. 上传 STEP 文件，并可附加二维图纸、材料说明及技术要求（附件首期允许人工查阅，不默认承诺自动解析）。
2. 后端检查用户权限、扩展名、STEP 内容特征、文件大小、文件 SHA-256；不信任文件名或扩展名。
3. 创建 `modelId`、`modelRevision`、`parseJobId`，保存原始文件；同一文件在相同解析配置下可复用结果，但不同用户的访问权限须独立控制。
4. CAD 服务导入文件，提取文件声明的协议、单位及导入诊断；报告损坏、空模型、不支持的模型类型、导入失败及警告。
5. 校验实体有效性。若需要修复，保留原始文件、记录修复操作和结果；在修复完成后统一分配几何面编号，不得在生成映射后再次改变拓扑。

### 3.2 OCCT 接口与责任

| API（参考） | 用途 |
|---|---|
| `STEPCAFControl_Reader`、XDE/XCAF | 读取 STEP 几何、支持的名称、颜色、装配及 GD&T/PMI |
| `TopExp::MapShapes`、`TopExp::MapShapesAndAncestors` | 枚举面、边、实体及边与相邻面的关系 |
| `BRepAdaptor_Surface`、`BRepAdaptor_Curve` | 识别解析曲面/曲线类型及相关参数 |
| `BRepGProp`、`BRepBndLib` | 面积、体积、重心、包围盒 |
| `BRepCheck_Analyzer` | 模型有效性检查 |
| `BRepClass3d_SolidClassifier` | 在合适容差下判断点与实体关系，辅助孔内外表面识别 |
| `BRepMesh_IncrementalMesh`、`BRep_Tool::Triangulation` | 网格化及获取每个拓扑面的三角网格 |
| `RWGltf_CafWriter` | 可作为 GLB 导出能力验证；生产映射方案见第 5 章 |

以上是接口选型，不代表已经编译运行。OCCT 版本、编译选项及 XDE/PMI 能力需在 POC 固定和验证。几何容差使用可配置策略，结合模型尺度、原始拓扑容差与单位，不使用一个全局固定浮点等式判断所有几何关系。

### 3.3 数据提取要求

- 基础数据：文件名、零件名称（若存在）、实体数量、包围盒、体积、重心、单位、坐标系、导入告警。
- 几何数据：面类型（平面、圆柱面、圆锥面、球面、环面、自由曲面等）、面积、边界、轴线、半径、可计算的尺寸及方向。
- 拓扑数据：实体 ID、面 ID、边 ID、相邻关系、边的凸/凹/光滑属性（无法判断时标记 unknown）。
- 制造信息：仅提取文件实际携带且解析器支持的 PMI、尺寸公差、形位公差及关联几何面。材料、粗糙度、热处理、螺纹规格等缺失时置空。
- 质量诊断：有效性、无法识别的曲面类型、几何修复、缺失信息、PMI 读取限制。

STEP 通常不保留 CATIA 原生建模历史。AP242 并不保证包含完整 PMI；须检查 CATIA 导出设置及 OCCT 实际读取能力。仅从几何获得的尺寸是模型几何值，不等同于图纸公差或制造要求。

### 3.4 几何编号及单位规范

- 同一 `modelRevision + artifactSetId` 下，面编号唯一，如 `S001-F000123`；边编号同理。不得将内存指针或 Three.js 临时对象编号当作 CAD 标识。
- 在一次解析中使用统一的拓扑映射，供识别、网格、PMI 关联、测量和输出共享。编号仅保证在同一产物集内有效，不承诺模型重新导出或修复后自动保持不变。
- 原始 B-Rep 及业务几何尺寸统一为 mm，角度为 degree。记录源单位、转换因子、原点及坐标约定。glTF 以米为长度单位、Y 轴向上；采用显式 CAD→viewer 变换（例如 Z-up CAD 到 Y-up 的旋转加 mm→m 缩放），保存其逆变换。禁止同时在导出器和前端重复转换。
- 重新解析产生新产物版本，已有人工特征不得直接挂到新面编号；需重新匹配、人工确认或保留旧版快照。

## 4. 加工特征识别引擎

### 4.1 原理

几何面不等于加工特征。构建属性邻接图（AAG）：节点为 B-Rep 面，边为共享拓扑边；附加曲面类型、几何参数、凸凹属性、邻接边界和轴向等信息。识别器按规则寻找候选面组，进行几何与实体校验，输出特征、依据、冲突与待确认项。

### 4.2 首期识别范围

| 优先级 | 特征 | 识别思路 | 限制/人工处理 |
|---|---|---|---|
| P0 | 通孔、盲孔 | 内圆柱面、同轴面合并、孔口与端部封闭关系、实体内外测试 | 相交孔、斜孔、非解析曲面及复杂孔底需报告不确定性 |
| P0 | 台阶孔、沉头孔 | 同轴多半径圆柱面或圆锥面、相邻台阶面 | 与倒角、复合孔区分；不得把孔底锥面当沉头 |
| P0 | 平面 | 平面分类、范围与方向 | 外表面不是天然的加工基准；基准需要标注或人工指定 |
| P1 | 简单直槽、矩形型腔 | 底面、侧壁、凹边及开口关系，计算宽度、深度等 | 复杂交叠、开放腔、曲面侧壁允许部分识别 |
| P1 | 简单圆角、倒角 | 相邻过渡曲面、角度、半径及边界 | 复杂变半径圆角、混合过渡标记待确认 |
| P2 | 复杂自由曲面、薄壁、交叉特征 | 专项算法和规则验证 | 首期不承诺自动完整识别 |

典型孔识别流程：枚举圆柱面 → 判断内外表面（不能只看曲面类型）→ 合并同轴、相连的分割面 → 找到孔口及底部 → 验证实体内外关系 → 提取直径、轴向、深度、关联面 → 输出识别依据。复合孔应记录分段结构，避免父特征与子特征重复计数。不同特征允许共享几何面（例如倒角与孔），应记录重叠关系而非强行排斥。

规则结果状态：`recognized`、`ambiguous`、`unsupported`。审核状态独立：`pending`、`confirmed`、`rejected`。自动识别成功不代表工艺人员已确认。首期不用未经校准的百分比伪装置信度；可采用 high/medium/low 分级及具体原因。

### 4.3 缺失信息与人工补充

| 场景 | 系统行为 |
|---|---|
| 已识别孔但无公差、粗糙度 | 保留几何尺寸；公差和粗糙度为 null，显示未标注 |
| 无法判断通孔或盲孔 | 保留候选面和计算依据，由用户修改类型或确认 |
| 漏识别的槽、螺纹等 | 用户通过选择一个或多个几何面创建特征，填写必要属性 |
| 工艺要求无法在模型上直接定位 | 可创建零件级技术要求，引用图纸或说明；不伪造几何面关联 |
| 错误识别 | 用户驳回、修改、拆分或合并，并记录原结果及变更原因 |

保留来源：`geometry`（精确计算）、`pmi`（文件标注）、`manual`（人工录入）、`ai_suggestion`（待验证建议）。手工修改不会直接修改原始 STEP 或 B-Rep。对几何尺寸的人工修订需单独存储为用户确认值，保留模型测量值与差异提示。必要数据缺失时按工艺规则设置阻断或明确豁免，不要求用户编造缺失值。

## 5. 三维模型展示设计（重点）

### 5.1 技术选型与两种模型分工

- 后端精确模型：STEP → OCCT B-Rep，负责计算、识别、PMI 关联、精确测量。
- 浏览器展示模型：B-Rep → 三角网格 → GLB，负责旋转、缩放、平移、选择和高亮。Web 端无需安装 CATIA、OCCT 客户端或插件。
- 前端 Three.js：`WebGLRenderer`、`PerspectiveCamera`（可选正交相机）、`OrbitControls`、`GLTFLoader`、`Raycaster`、`BufferGeometry`。
- React 负责业务状态和布局，Three.js 负责画布生命周期。初期不引入 React Three Fiber，避免同时维护两套渲染抽象；如团队后续有统一组件化需求可评估。
- 不推荐把 STL 作为最终展示主格式：STL 主要是三角面数据，缺乏足够的结构及业务关联机制。GLB 适合打包顶点、索引、法向、材质和节点，但默认也不会自动保留 CAD 面 ID。

### 5.2 必须解决的技术：CAD 面与渲染三角形映射

如果只导出一个普通 GLB，前端可能只能选中整个零件或某个渲染三角形，不知道该位置对应哪一个 B-Rep 面。因此必须在同一次网格输出中建立并验证映射，不可在导出后按空间坐标猜测面 ID。

**POC 推荐 A：每个 CAD 面对应一个独立 Mesh/primitive。**

1. 对已编号的 B-Rep 模型执行 `BRepMesh_IncrementalMesh`；线性偏差与角度偏差可配置并记录。
2. 遍历每个 `TopoDS_Face`，使用 `BRep_Tool::Triangulation` 获取网格。应用面位置变换，按面方向修正三角形绕序及法向，应用第 3.4 节规定的坐标转换。
3. 显式构建 GLB 节点/网格数据，命名为唯一面 ID（如 `S001-F000123`），可同时写入 glTF extras；生成 `face-map.json`。如使用 `RWGltf_CafWriter`，必须验证它能否在选定配置中保持逐面映射；如不能，使用自定义 GLB 组装或额外按面导出网格，不能假定原生导出器自动满足业务要求。
4. `GLTFLoader` 加载后建立 `faceId -> Mesh` 与 `Mesh -> faceId` 两套索引，并校验所有映射面均能找到对应对象；不依赖 Three.js 随机生成的 UUID。
5. 用户点击模型时，使用 `Raycaster.intersectObjects()` 获取被拾取的对象，根据索引找到 faceId；查找所属特征列表。一个面属于多个特征时展示候选项。
6. 点击特征列表时，根据 `feature.faceIds` 高亮对应模型面；选择颜色使用独立材质/覆盖层，不应修改所有共享材质的对象。未关联特征的面也能选择和创建特征。

**后续优化 B：合并 Mesh，保留三角形区间或逐三角形映射。** 大型模型逐面 Mesh 会增加 draw call，可按实体/材质合并几何，在最终输出拓扑顺序中记录 `meshKey + triangleStart + triangleCount -> faceId`，或者逐三角形索引。拾取时以 `intersection.faceIndex` 对应的实际加载后三角形顺序查询。若发生压缩、优化、重排、分片，必须重建并测试映射。高亮可使用选中三角形子网格或自定义着色方案。未验证映射完整性前，不启用会改变索引顺序的网格优化。

### 5.3 模型产物约定

| 文件 | 内容 |
|---|---|
| `source.step` | 原始设计模型，不可覆盖 |
| `model.brep` / XDE 持久化文件 | 精确几何及按需保存的 XDE 属性；保存格式通过 POC 确定 |
| `geometry.json` | 几何拓扑索引、零件属性、单位、诊断 |
| `features.json` | 自动识别结果及依据（不可变基线） |
| `pmi.json` | 实际读取的标注和无法关联项 |
| `model.glb` | 浏览器网格 |
| `face-map.json` | CAD 几何面与 GLB 节点/三角形映射 |
| `manifest.json` | 文件哈希、版本、配置、坐标转换、生成时间、映射模式 |

示例 `face-map.json`（逐面模式，非实际解析结果）：

```json
{
  "schemaVersion": "1.0",
  "modelId": "M001",
  "modelRevision": 1,
  "artifactSetId": "A001",
  "mappingMode": "face_mesh",
  "cadUnit": "mm",
  "viewerUnit": "m",
  "faces": [
    {"faceId": "S001-F000123", "meshKey": "S001-F000123"},
    {"faceId": "S001-F000124", "meshKey": "S001-F000124"}
  ]
}
```

实际 `manifest.json` 应包含明确的 4×4 变换矩阵、矩阵存储顺序以及逆矩阵（或可逆变换规则），不是只依靠上述单位字段。映射与 GLB 必须来自同一产物版本，并以哈希或等价完整性机制校验；无映射时允许只读预览，但禁止按面关联特征。

### 5.4 Three.js 核心实现示意

以下为拾取关键逻辑，非完整可运行组件；依赖 `canvas`、`camera`、`modelRoot` 已初始化，且 GLB 唯一面节点名符合本方案。

```javascript
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const meshToFace = new Map();
const faceToMeshes = new Map();
const meshKeyToFace = new Map(faceMap.faces.map(f => [f.meshKey, f.faceId]));

// POC：每个映射对象必须是实际可拾取的 Mesh，加载后校验名称唯一及覆盖率。
modelRoot.traverse(obj => {
  if (!obj.isMesh) return;
  const faceId = meshKeyToFace.get(obj.name);
  if (!faceId) return;
  meshToFace.set(obj, faceId);
  const list = faceToMeshes.get(faceId) || [];
  list.push(obj);
  faceToMeshes.set(faceId, list);
});

function pickFace(event) {
  const rect = canvas.getBoundingClientRect();
  pointer.set(
    (event.clientX - rect.left) / rect.width * 2 - 1,
    -((event.clientY - rect.top) / rect.height) * 2 + 1
  );
  raycaster.setFromCamera(pointer, camera);
  const hit = raycaster.intersectObjects(modelRoot.children, true)[0];
  return hit ? (meshToFace.get(hit.object) || null) : null;
}
```

正式实现要区分鼠标拖动和点击；支持按住 Ctrl/Shift 多选；模型切换时销毁 geometry、material、texture、controls、事件监听和 renderer 相关资源；使用 `ResizeObserver` 适配画布，限制设备像素比，避免重复动画循环。模型由受权限控制的同源接口加载，不直接访问任意文件路径。

### 5.5 查看器功能优先级

| 阶段 | 功能 |
|---|---|
| P0 | GLB 加载、进度/错误、自动适配视角、旋转、平移、缩放、视图复位、按面拾取、特征双向高亮、多面选择、未识别面补充特征 |
| P1 | 正/侧/俯视等标准视角、CAD 边线显示、隐藏/隔离选中面、按特征分类着色、精确测量工具 |
| P2 | 剖切面、PMI 三维标注呈现、复杂模型分块和性能优化、装配树及实例选择 |

边线建议由 OCCT 拓扑边离散后输出，不将 Three.js 三角网格边误认为真实 CAD 边。精确孔径、面间距等由 OCCT 服务按几何 ID 计算；前端网格点拾取只适合近似交互定位，不能作为制造测量的权威依据。剖切和边线显示在 P1/P2 验证时须避免不可见几何误拾取。

## 6. 前端工作台设计

保持 Ant Design 管理系统风格，在智能工艺任务详情页的「文件解析与特征分析」节点中切换内容，不额外拆为多个业务页面。

```text
+-----------------------------------------------------------------------+
| 智能工艺任务 / 零件编号 / 解析状态 / 重新解析 / 保存 / 确认进入下一步 |
| [文件解析与特征分析] --> [工艺路线] --> [工序编辑] --> [工艺确认]    |
+------------------+-------------------------------+--------------------+
| 文件与零件信息    |  三维模型查看区               | 特征属性与技术要求  |
| STEP / 单位 / 材料|  旋转 / 平移 / 缩放 / 复位    | 类型 / 几何尺寸     |
| 识别统计          |                               | 公差 / 粗糙度       |
| 特征分类与列表    |        3D Canvas              | 来源 / 识别依据     |
| 通孔 / 盲孔 / 槽  |                               | 审核状态 / 修改原因 |
| 未确认 / 未识别   |  已选中面：2                  | 保存 / 驳回 / 确认  |
+------------------+-------------------------------+--------------------+
| 解析告警、缺失数据、修改记录、智能体建议                                |
+-----------------------------------------------------------------------+
```

建议左右面板可收起，模型区域占主要空间。界面属于方案示意，具体尺寸与布局应遵循现有系统页面设计文档。

交互要求：

1. 列表点击 → 模型高亮 → 属性面板显示；模型点击 → 定位对应特征，若存在多个则选择目标。
2. 未识别面选择 → 新增特征 → 填写类型及参数 → 保存，允许多个面构成同一特征。无法定位的技术要求可在零件级补充。
3. 解析成功但存在部分失败或缺失 → 明确警告，不显示虚假的 100% 识别完成率。
4. 重新解析时提示人工数据影响；原审核快照保留。过期前端响应不能覆盖当前模型版本。
5. 确认进入下一步时，由 Java 后端再次验证数据、版本及必要字段；下一节点消费不可变的审核快照，而非正在编辑的临时结果。

## 7. 数据模型与接口

### 7.1 特征 JSON 数据契约

以下示例为模拟数据。自动识别数据和人工确认数据应区分，并保留历史。

```json
{
  "schemaVersion": "1.0",
  "modelId": "M001",
  "modelRevision": 1,
  "artifactSetId": "A001",
  "unit": "mm",
  "features": [
    {
      "featureId": "F001",
      "type": "through_hole",
      "faceIds": ["S001-F000123", "S001-F000124"],
      "geometry": {
        "diameter": 10.0,
        "depth": 20.0,
        "axisOrigin": [30, 40, 0],
        "axisDirection": [0, 0, 1]
      },
      "manufacturingRequirements": {
        "dimensionTolerance": null,
        "surfaceRoughnessRaUm": null,
        "threadSpecification": null
      },
      "fieldSources": {
        "geometry.diameter": "geometry",
        "geometry.depth": "geometry"
      },
      "source": "geometry",
      "recognitionStatus": "recognized",
      "confidenceLevel": "high",
      "evidence": {"ruleId": "HOLE-THROUGH-01", "ruleVersion": "1.0"},
      "reviewStatus": "pending",
      "revision": 1
    }
  ]
}
```

`faceIds` 与 face-map 同版本；`axisDirection` 为单位向量，轴的正负方向不是默认刀具进入方向。字段名称应明确单位，粗糙度字段使用 μm。空值表示未知或未读取；不适用通过额外状态表达。特征来源和字段来源分别记录，不能因人工补充某个字段就抹去原几何计算来源。

### 7.2 MySQL 建议表

| 表 | 用途与核心字段 |
|---|---|
| `cad_model` | id、task_id、revision、source_sha256、source_path、unit、status |
| `cad_parse_job` | id、model_id、artifact_set_id、status、stage、progress、error_code、config_version |
| `cad_artifact` | artifact_set_id、type、storage_key、sha256、size、schema_version |
| `cad_feature` | id、model_id、artifact_set_id、type、geometry_json、requirements_json、recognition_status、review_status、revision |
| `cad_feature_face` | feature_id、artifact_set_id、face_id；支持多对多 |
| `cad_feature_revision` | feature_id、revision、before_json、after_json、operator_id、reason、created_at |
| `cad_review_snapshot` | id、task_id、model_id、artifact_set_id、snapshot_json/path、reviewer_id、confirmed_at |

精确几何、GLB、原始 STEP 和大型拓扑 JSON 存文件存储，不放 MySQL 大 BLOB；数据库保存索引及业务可查询字段。增加唯一约束、版本校验、权限过滤；使用事务保证确认快照与工作流状态同步。

### 7.3 外部 API（建议契约）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/tasks/{taskId}/cad-models` | multipart 上传 STEP，返回 modelId、parseJobId |
| GET | `/api/cad/jobs/{jobId}` | 查询解析阶段、状态、进度、告警 |
| POST | `/api/cad/models/{modelId}/parse` | 重新解析，返回新 jobId |
| GET | `/api/cad/models/{modelId}/artifacts/{artifactSetId}/manifest` | 读取指定版本产物清单 |
| GET | `/api/cad/models/{modelId}/artifacts/{artifactSetId}/files/{type}` | 获取受控 GLB、映射及其他文件 |
| GET | `/api/cad/models/{modelId}/features?artifactSetId=...` | 获取特征及人工审核状态 |
| POST | `/api/cad/models/{modelId}/features` | 创建人工特征（传版本、faceIds、字段） |
| PATCH | `/api/cad/features/{featureId}` | 修改特征，传 expectedRevision 做并发校验 |
| POST | `/api/cad/features/{featureId}/review` | 确认/驳回，记录操作者与理由 |
| POST | `/api/cad/models/{modelId}/measurements` | 请求 OCCT 精确测量（P1） |
| POST | `/api/tasks/{taskId}/feature-analysis/confirm` | 提交审核，生成快照并推进工作流 |

解析服务内部接口可采用 `POST /internal/cad/parse`，接受受控的文件标识和配置；执行沙箱内本地 CLI 或受控服务返回结果清单，不接受任意命令和外部 URL。首期前端轮询任务状态即可，不强制引入 WebSocket 或消息队列。

任务状态建议：`QUEUED -> PARSING -> RECOGNIZING -> MESHING -> VALIDATING -> SUCCEEDED/PARTIAL/FAILED`；取消状态 `CANCELLED`。阶段与百分比需来自实际处理进度，无法精确计算时显示不定进度。`PARTIAL` 允许用户处理有用结果，但损坏映射或无有效几何不得进入正常审核。

## 8. AI 智能体设计

智能体作为解析和分析工具的调度者，不直接读取 STEP 字符串猜测复杂几何，不负责最终精度判断。Java 控制权限和状态，CAD 服务负责确定性计算，智能体仅使用白名单工具。

| 工具 | 输入/输出与职责 |
|---|---|
| `parse_cad_file` | modelId → parseJobId；触发已授权的确定性解析 |
| `get_part_properties` | modelId + artifactSetId → 基本属性及告警 |
| `list_features` | 模型版本及筛选 → 分页特征摘要 |
| `get_feature_detail` | featureId + version → 几何、来源、识别依据 |
| `get_face_geometry` | faceIds + version → 精确几何数据 |
| `get_pmi_data` | modelId + version → 标注及未关联信息 |
| `query_knowledge_base` | 特征、材料、要求 → 厂内工艺规则及出处 |
| `propose_feature_update` | 建议修改值、原因、引用依据 → 待人工确认建议 |

约束：结构化输出通过 JSON Schema 校验；空值保持未知；工具错误应报告，不能伪造成功。AI 不可直接改写已审核结果或推进工作流，不可将企业 STEP 数据发送至未经授权的外部模型服务。智能体应输出可追踪的工具数据依据与工艺规则引用，而非要求保存私有思维过程。几何 JSON 可能非常大，按需分页获取特征和局部面关系，不将全部三角网格送入模型上下文。

## 9. 项目目录建议

保持原有 frontend/backend 两个主工程，CAD 服务作为独立构建子工程置于 backend 内，避免改变已定的主目录结构。

```text
intelligent-process-system/
├── frontend/
│   └── src/
│       ├── components/cad-viewer/
│       ├── pages/intelligent-task/feature-analysis/
│       ├── services/cad.js
│       └── hooks/useCadSelection.js
├── backend/
│   ├── src/main/java/.../cad/       # Java 业务、接口、任务、审核
│   └── cad-service/                # C++ / OCCT 独立子工程
│       ├── CMakeLists.txt
│       ├── src/{import,geometry,recognition,mesh,export}/
│       ├── include/
│       ├── schemas/
│       ├── tests/
│       └── README.md
├── docs/technical/
│   └── CAD-STEP-OCCT-technical-design.md
└── README.md
```

目录仅是建议；如现有项目已有规范，应优先复用，不擅自迁移已验收页面或改变工作流。C++ 服务可以独立发布、部署、测试，不要求 Java 进程直接加载 OCCT 原生库。

## 10. POC 任务划分与验收

先完成真实数据验证，再扩展识别算法与正式业务模块。每阶段须交付运行方法、源代码、测试记录、实际输出和未解决问题；不能仅提交界面 Mock 或声称实现。

| 任务 | 开发内容 | 验收产物 |
|---|---|---|
| POC-01 | 固定依赖、构建 C++/OCCT CLI；读取 STEP | 构建说明、解析诊断、实际模型属性 JSON |
| POC-02 | 拓扑索引及几何计算 | geometry.json；与 CATIA/图纸尺寸核对 |
| POC-03 | 逐面三角网格、GLB 与 face-map | GLB、映射、manifest；单位、方向、面 ID 检查 |
| POC-04 | React + Three.js 独立查看器 | 真模型加载、旋转缩放、拾取、面高亮、资源释放 |
| POC-05 | 基础孔和平面规则识别 | features.json；人工标注对比、误识别及遗漏报告 |
| POC-06 | PMI 读取及人工补充、列表/模型双向关联 | 缺失项状态、人工操作记录、关联回归测试 |
| POC-07 | 槽/型腔/过渡面识别扩展 | 规则测试、识别适用范围和失败样例 |
| POC-08 | Java 调度、持久化及智能体工具 | 可运行接口、完整审核快照、权限与异常验证 |
| POC-09 | 工业样件回归及性能评估 | 3–5 个真实样件完整测试报告、后续问题清单 |

POC-03/04 可在完整加工特征识别前进行，用少量已知面 ID 检验映射，以尽早验证用户关心的三维展示问题。POC-05 与 POC-07 不应阻塞用户对未识别特征的人工录入能力。

### 10.1 测试样件与真实基准

建议先用可公开/自行构造的板类、支架类、带复合孔和槽的模型做单元验证，再选择 3–5 个获准使用的真实零件：简单孔板、支架、含台阶孔/盲孔零件、复杂型腔件或轴类。尽量包含一个不带 PMI 和一个带 PMI 的样件。由工艺人员提供标准特征及对应几何面、图纸尺寸和允许误差，不能把算法自身输出作为真值。

| 指标 | POC 验收要求（建议） |
|---|---|
| 导入成功 | 对约定支持范围内的有效测试样件均能导入；失败有错误码及日志 |
| 几何精度 | 已知直径、深度等与基准对比，按预先确定的模型精度容差判定；建议初步测试目标绝对误差 ≤0.01 mm，复杂曲面/图纸公差另行规定 |
| 面映射 | 声明可选择的网格面映射覆盖率 100%，无重复歧义 ID、无悬空映射，已抽查的拾取和高亮均正确 |
| 坐标转换 | 用已知尺寸和基准点验证 mm/m 比例、轴向、正逆变换；无镜像或重复缩放 |
| 特征准确性 | 分类型记录 TP/FP/FN、Precision、Recall；记录面组匹配及参数误差；首批真实模型只做能力基线，不作为所有厂内模型的保证 |
| 未识别处理 | 可选择未关联面新增特征、修订自动特征、补充无标注值，并保留来源和历史 |
| 文件异常 | 无效 STEP、无实体、不支持装配、大文件、超时等均有明确处理及提示 |
| 业务一致性 | 不同模型版本不会交叉关联；未确认结果不能绕过后端审核进入下一节点 |
| 性能 | 记录文件体积、面数、三角形数、GLB 体积、解析耗时、首屏时间、FPS、内存；先在约定测试机器建立基线再定阈值 |
| 资源与安全 | 测试反复切换模型、并发任务、跨用户访问、取消和超时；不产生未授权文件访问 |

特征评分规则：先人工定义特征匹配标准（类型、面组、主要尺寸及容差），一对一匹配后计算 Precision = TP/(TP+FP)，Recall = TP/(TP+FN)。分母为 0 时标记 N/A。允许明确规定复合特征及子特征的统计口径，防止重复计数。真实样本量有限时不要把少量样件的准确率宣传为生产总体准确率。

## 11. 部署、安全与风险

- Java 与 CAD 服务部署在受控内网；推荐 Linux 作为服务端目标环境，但需验证现有操作系统、编译器、架构、OCCT 依赖及浏览器 WebGL 支持。提供离线依赖安装清单和版本锁定。
- 对 CAD 解析进程设定 CPU/内存、超时、文件大小、临时目录配额及并发限制；以非特权账户运行，禁止未经授权的外网访问，避免恶意 STEP 导致资源耗尽。
- 所有原始文件、派生模型、图纸和 AI 分析结果继承任务权限；下载接口必须鉴权，日志避免写入完整设计文件、密钥或敏感技术信息。
- 文件产物先写入临时目录，全部完成并校验后原子发布；不允许旧版本 JSON 与新 GLB 混用。
- 保存第三方依赖、许可证及其 NOTICE。OCCT 的实际许可证义务、Analysis Situs 核心与商业扩展的范围以及内网/分发方式，须按选定版本核实；不能把开源核心等同于全套商业识别功能免费。
- 主要风险：STEP 导出丢失标注、自由曲面导致规则失效、复杂特征相交、面编号变化、GLB 网格重排、逐面 Mesh 性能、AI 对未知制造要求进行臆测。对应措施为真实样本验证、显式映射、版本绑定、可解释规则、人工确认与按需优化。

## 12. 给 AI 开发智能体的执行约束

1. 先阅读项目已有 `AGENTS.md`、系统设计、页面原型和前后端规范；如有冲突，记录并提出调整，不擅自替换既有技术栈。
2. 优先完成 POC-01 到 POC-04，用真实 STEP 输出模型文件与映射，不得以手绘几何、写死特征或静态截图冒充解析。
3. 先确认导出 GLB 的每一个可选面能回溯至同版本 B-Rep 面，再开始复杂识别算法。所有关键接口必须有 schema、错误码和测试。
4. 对缺失标注、无法识别的特征必须保留未知状态及人工处理入口。不得自动生成没有来源的公差、粗糙度、材料、螺纹或加工要求。
5. 每阶段提交代码、依赖版本、可重复执行命令、输入输出样例、实际测试日志、验收结果、已知问题和下一阶段建议。未经验收不修改已确认页面与数据契约。
6. 本方案定义的是技术 POC 及目标架构，不等同于现有代码已具备这些能力；不得声称已通过未执行的测试。

## 13. 官方技术参考

以下为技术选型参考，访问核对日期 2026-12-01；具体接口及许可证以最终锁定版本为准。

1. OCCT STEP Translator — https://www.occt3d.com/dev/doc/overview/html/occt_user_guides__step.html
2. OCCT Extended Data Exchange — https://www.occt3d.com/dev/doc/overview/html/occt_user_guides__xde.html
3. OCCT Mesh — https://www.occt3d.com/dev/doc/overview/html/occt_user_guides__mesh.html
4. OCCT Data Exchange Wrapper — https://occt3d.com/dev/doc/overview/html/occt_user_guides__de_wrapper.html
5. OCCT BRepAdaptor_Surface — https://www.occt3d.com/dev/doc/refman/html/class_b_rep_adaptor___surface.html
6. Three.js GLTFLoader — https://threejs.org/docs/pages/GLTFLoader.html
7. Three.js Raycaster — https://threejs.org/docs/pages/Raycaster.html
8. Three.js BufferGeometry — https://threejs.org/docs/pages/BufferGeometry.html
9. Analysis Situs 开源核心与 CNC 识别说明 — https://www.analysissitus.org/features/features_recognize-cnc-milling-features.html

---

**当前待验证项：** 尚未取得真实 STEP 文件、CATIA 的导出配置、目标服务器及浏览器环境。OCCT 版本、识别算法覆盖率、PMI 读取范围、网格导出映射与性能均未进行实测。本文已确定技术方向并提供实施与验收要求，不是实际运行报告。
