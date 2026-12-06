package cn.example.smartprocess;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.annotation.PreDestroy;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
class FeatureGovernanceService {
  record Draft(String id, String code, String ownerId, Integer baseVersion, int revision,
               String status, JsonNode definition, String contentHash) {}
  record Review(String id, String draftId, int revision, String contentHash, String submitterId,
                String reviewerId, String status, String note) {}
  record Version(String code, int version, JsonNode definition, String contentHash, String publishedBy,
                 boolean active, boolean enabled) {}
  record SampleRow(String id, String code, String ownerId, String jobId,
                   String polarity, JsonNode expected, JsonNode asset) {}
  record TestRow(String id, String draftId, int revision, String contentHash,
                 String ownerId, String status, JsonNode report) {}
  private record Pointer(Integer active, int next, boolean enabled) {}
  record Release(int version, boolean enabled) {}
  record Script(String code, Draft draft, JsonNode definition, String currentHash, String status) {}

  private static final Set<String> EDITABLE = Set.of("DRAFT", "VALIDATED", "TESTED", "REJECTED");
  private static final Set<String> FIELDS = Set.of("code", "name", "type", "family", "description",
      "recognitionMode", "roles", "outputs", "config", "execution", "ownership", "algorithm");
  private static final String VERSIONS = """
      SELECT v.*, (d.enabled AND v.version = d.active_version) AS active, d.enabled
      FROM feature_governance_version v JOIN feature_governance_definition d ON v.code = d.code
      """;
  private final JdbcTemplate db;
  private final ObjectMapper json;
  private final ObjectProvider<FeatureRecognitionGateway> gateway;
  private final ThreadPoolExecutor executor = new ThreadPoolExecutor(1, 1, 0, TimeUnit.SECONDS,
      new ArrayBlockingQueue<>(4), task -> {
        Thread worker = new Thread(task, "feature-governance-test");
        worker.setDaemon(true);
        return worker;
      });

  FeatureGovernanceService(JdbcTemplate db, ObjectMapper json, ObjectProvider<FeatureRecognitionGateway> gateway) {
    this.db = db;
    this.json = json;
    this.gateway = gateway;
  }

  @PreDestroy void stopTests() {
    executor.shutdownNow();
  }

  Map<String, Object> index(String actor, boolean viewReviews, boolean viewSource) {
    List<Draft> drafts = viewSource ? db.query(
        "SELECT * FROM feature_governance_draft WHERE owner_id = ? OR ? ORDER BY updated_at DESC",
        this::draft, actor, viewReviews) : List.of();
    List<Version> versions = db.query(VERSIONS + " ORDER BY v.code, v.version DESC", this::version);
    if (!viewSource) versions = versions.stream().map(this::withoutSource).toList();
    List<Review> reviews = db.query("""
        SELECT r.* FROM feature_governance_review r JOIN feature_governance_draft d ON r.draft_id=d.id
        WHERE d.owner_id = ? OR ? ORDER BY r.submitted_at DESC
        """, this::review, actor, viewReviews);
    List<SampleRow> samples = viewSource ? db.query(
        "SELECT * FROM feature_governance_sample WHERE owner_id = ? ORDER BY created_at DESC",
        this::sample, actor) : List.of();
    List<TestRow> tests = db.query("""
        SELECT t.* FROM feature_governance_test t JOIN feature_governance_draft d ON t.draft_id=d.id
        WHERE d.owner_id = ? OR ? ORDER BY t.created_at DESC
        """, this::test, actor, viewReviews);
    Map<String, Release> releases = db.query("""
        SELECT code,active_version,enabled FROM feature_governance_definition WHERE active_version IS NOT NULL ORDER BY code
        """, result -> {
      Map<String, Release> pointers = new LinkedHashMap<>();
      while (result.next()) pointers.put(result.getString("code"),
          new Release(result.getInt("active_version"), result.getBoolean("enabled")));
      return pointers;
    });
    return Map.of("drafts", drafts, "versions", versions, "reviews", reviews, "samples", samples,
        "tests", tests, "releases", releases);
  }

  JsonNode schema() {
    return runtime().schema();
  }

  List<Version> versions(String code, boolean viewSource) {
    return db.query(VERSIONS + " WHERE v.code=? ORDER BY v.version DESC", this::version, featureCode(code)).stream()
        .map(version -> viewSource ? version : withoutSource(version)).toList();
  }

  private Draft workingDraft(String actor, String code) {
    return db.query("""
        SELECT * FROM feature_governance_draft WHERE owner_id=? AND code=?
        AND status NOT IN ('PUBLISHED','REJECTED') ORDER BY updated_at DESC LIMIT 1
        """, this::draft, actor, code).stream().findFirst().orElse(null);
  }

  Script script(String actor, String rawCode) {
    String code = featureCode(rawCode);
    Draft draft = workingDraft(actor, code);
    Version current = db.query(VERSIONS + " WHERE v.code=? AND v.version=d.active_version", this::version, code)
        .stream().findFirst().orElse(null);
    return new Script(code, draft, draft != null ? draft.definition() : current != null ? current.definition() : null,
        current == null ? null : current.contentHash(),
        draft != null ? draft.status() : current == null ? null : current.active() ? "PUBLISHED" : "DISABLED");
  }

  @Transactional
  Draft editScript(String actor, String rawCode, JsonNode data) {
    String code = featureCode(rawCode);
    Pointer pointer = pointer(code, true);
    if (!code.equals(data.path("definition").path("code").asText())) invalid("特征编码应与所选脚本一致。");
    if (pointer.active() == null || !versionById(code, pointer.active()).contentHash().equals(data.path("currentHash").asText())) {
      throw conflict("当前识别脚本已更新，请重新打开草稿。");
    }
    if (workingDraft(actor, code) != null) throw conflict("该编码已有本人的在办草稿。");
    return create(actor, json.createObjectNode().set("definition", data.path("definition")));
  }

  Map<String, Object> recognitionPlan() {
    List<JsonNode> active = db.query(VERSIONS + " WHERE d.enabled AND v.version=d.active_version ORDER BY v.code", this::version)
        .stream().map(Version::definition)
        .filter(row -> "AUTO".equals(row.path("recognitionMode").asText())).toList();
    if (!active.isEmpty()) runtime();
    return Map.of("definitions", active, "planHash", hash(json.valueToTree(active)));
  }

  @Transactional
  Draft create(String actor, JsonNode data) {
    ObjectNode definition = definition(data.path("definition"));
    String code = definition.path("code").asText();
    db.update("""
        INSERT INTO feature_governance_definition (code) VALUES (?)
        ON DUPLICATE KEY UPDATE code=feature_governance_definition.code
        """, code);
    Pointer pointer = pointer(code, true);
    Integer base = data.has("baseVersion") ? optionalInteger(data, "baseVersion") : pointer.active();
    currentBase(pointer, base);
    String id = id();
    db.update("""
        INSERT INTO feature_governance_draft (id,code,owner_id,base_version,revision,status,definition,content_hash)
        VALUES (?,?,?,?,1,'DRAFT',?,?)
        """, id, code, actor, base, definition.toString(), hash(definition));
    return draftById(id, false);
  }

  @Transactional
  Draft update(String actor, String id, JsonNode data) {
    Draft draft = editable(actor, draftById(id, true), expectedRevision(data));
    ObjectNode definition = definition(data.path("definition"));
    if (!draft.code().equals(definition.path("code").asText())) invalid("草稿编码不可更改。");
    db.update("""
        UPDATE feature_governance_draft SET revision=revision+1,status='DRAFT',definition=?,content_hash=?
        WHERE id=?
        """, definition.toString(), hash(definition), id);
    return draftById(id, false);
  }

  Draft validate(String actor, String id, JsonNode data) {
    Draft draft = editable(actor, draftById(id, false), expectedRevision(data));
    if ("REJECTED".equals(draft.status())) throw conflict("请先保存驳回草稿的新修订。");
    verifyDependencies(draft.code(), draft.definition(), new HashSet<>());
    if (automatic(draft)) runtime().validate(draft.definition());
    affected(db.update("""
        UPDATE feature_governance_draft SET status=IF(status='TESTED','TESTED','VALIDATED'),updated_at=CURRENT_TIMESTAMP(6)
        WHERE id=? AND revision=? AND status IN ('DRAFT','VALIDATED','TESTED')
        """, id, draft.revision()));
    return draftById(id, false);
  }

  SampleRow registerSample(String actor, JsonNode data) {
    String code = featureCode(data.path("code").asText());
    String jobId = text(data, "jobId", 160);
    String polarity = text(data, "polarity", 12);
    JsonNode expected = data.path("expected");
    if (!Set.of("POSITIVE", "NEGATIVE").contains(polarity) || !expected.isArray() || expected.size() > 256
        || expected.toString().length() > 65_536 || (expected.isEmpty() != polarity.equals("NEGATIVE"))) {
      invalid("请标注与正反例类型一致的预期结果。");
    }
    pointer(code, false);
    JsonNode asset = runtime().pinSample(actor, jobId, expected);
    if (asset == null || !asset.isObject() || !asset.path("modelHash").asText().matches("[0-9a-f]{64}")) {
      throw unavailable();
    }
    String id = id();
    db.update("""
        INSERT INTO feature_governance_sample (id,code,owner_id,job_id,polarity,expected,asset)
        VALUES (?,?,?,?,?,?,?)
        """, id, code, actor, jobId, polarity, expected.toString(), asset.toString());
    return sampleById(id);
  }

  TestRow startTest(String actor, String id, JsonNode data) {
    Draft draft = editable(actor, draftById(id, false), expectedRevision(data));
    if (!Set.of("VALIDATED", "TESTED").contains(draft.status()) || !automatic(draft)) {
      throw conflict("请先校验自动识别草稿。");
    }
    FeatureRecognitionGateway runtime = runtime();
    JsonNode selected = data.path("sampleIds");
    if (!selected.isArray() || selected.isEmpty() || selected.size() > 20) invalid("请选择 1 至 20 个确认样件。");
    List<FeatureRecognitionGateway.Sample> samples = new ArrayList<>();
    Set<String> ids = new HashSet<>();
    for (JsonNode value : selected) {
      if (!value.isTextual() || !ids.add(value.asText())) invalid("样件列表包含无效或重复编号。");
      SampleRow sample = sampleById(value.asText());
      if (!actor.equals(sample.ownerId()) || !draft.code().equals(sample.code())) throw missing();
      samples.add(new FeatureRecognitionGateway.Sample(sample.id(), sample.polarity(), sample.asset(), sample.expected()));
    }
    String testId = id();
    db.update("""
        INSERT INTO feature_governance_test (id,draft_id,revision,content_hash,owner_id,status)
        VALUES (?,?,?,?,?,'QUEUED')
        """, testId, id, draft.revision(), draft.contentHash(), actor);
    try {
      executor.execute(() -> runTest(runtime, actor, draft, List.copyOf(samples), testId));
    } catch (RejectedExecutionException busy) {
      db.update("UPDATE feature_governance_test SET status='FAILED' WHERE id=?", testId);
      throw new ApiException(HttpStatus.TOO_MANY_REQUESTS, "FEATURE_TEST_BUSY", "识别测试队列已满。");
    }
    return testById(testId);
  }

  TestRow testResult(String actor, String testId, boolean reviewer) {
    TestRow test = testById(testId);
    if (!reviewer && !actor.equals(test.ownerId())) throw missing();
    return test;
  }

  private void runTest(FeatureRecognitionGateway gateway, String actor, Draft draft,
                       List<FeatureRecognitionGateway.Sample> samples, String testId) {
    db.update("UPDATE feature_governance_test SET status='RUNNING' WHERE id=?", testId);
    String status = "FAILED";
    ObjectNode report = json.createObjectNode();
    report.set("sampleIds", json.valueToTree(samples.stream().map(FeatureRecognitionGateway.Sample::id).toList()));
    List<String> polarities = samples.stream().map(FeatureRecognitionGateway.Sample::polarity).distinct().toList();
    report.set("polarities", json.valueToTree(polarities));
    boolean independent = samples.stream().filter(sample -> "POSITIVE".equals(sample.polarity()))
        .anyMatch(positive -> samples.stream().anyMatch(negative -> "NEGATIVE".equals(negative.polarity())
            && !positive.asset().path("modelHash").asText().equals(negative.asset().path("modelHash").asText())));
    report.put("independentModels", independent);
    try {
      var result = gateway.run(actor, draft.definition(), samples);
      if (result != null && result.evidence() != null && result.evidence().isObject()
          && result.evidence().toString().length() <= 262_144) {
        report.set("evidence", result.evidence());
        if (result.passed()) status = "PASSED";
      } else {
        report.put("errorCode", "FEATURE_TEST_INVALID_RECEIPT");
      }
    } catch (RuntimeException error) {
      report.put("errorCode", "FEATURE_TEST_FAILED");
    }
    db.update("UPDATE feature_governance_test SET status=?,report=? WHERE id=?", status, report.toString(), testId);
    if ("PASSED".equals(status) && independent) {
      db.update("""
          UPDATE feature_governance_draft SET status='TESTED' WHERE id=? AND revision=? AND content_hash=?
            AND status IN ('VALIDATED','TESTED')
          """, draft.id(), draft.revision(), draft.contentHash());
    }
  }

  @Transactional
  Review submit(String actor, String id, JsonNode data) {
    Draft draft = editable(actor, draftById(id, true), expectedRevision(data));
    ready(draft);
    currentBase(pointer(draft.code(), false), draft.baseVersion());
    verifyDependencies(draft.code(), draft.definition(), new HashSet<>());
    String reviewId = id();
    db.update("""
        INSERT INTO feature_governance_review (id,draft_id,revision,content_hash,submitter_id,status)
        VALUES (?,?,?,?,?,'SUBMITTED')
        """, reviewId, id, draft.revision(), draft.contentHash(), actor);
    db.update("UPDATE feature_governance_draft SET status='SUBMITTED' WHERE id=?", id);
    return reviewById(reviewId, false);
  }

  @Transactional
  Review decide(String actor, String id, JsonNode data, boolean approve) {
    if (approve) lockCatalog();
    Review review = reviewById(id, true);
    Draft draft = draftById(review.draftId(), true);
    if (review.submitterId().equals(actor) || draft.ownerId().equals(actor)) forbidden("审核员不能审批自己的草稿。");
    matchRevision(draft, expectedRevision(data));
    if (!"SUBMITTED".equals(review.status()) || !"SUBMITTED".equals(draft.status())
        || !review.contentHash().equals(draft.contentHash()) || review.revision() != draft.revision()) throw conflict();
    String note = approve ? optionalNote(data) : text(data, "note", 1000);
    if (approve) {
      if (automatic(draft)) assertPassingSuite(draft);
      Pointer pointer = pointer(draft.code(), true);
      currentBase(pointer, draft.baseVersion());
      verifyDependencies(draft.code(), draft.definition(), new HashSet<>());
      verifyDependents(draft.code(), pointer.next());
      if (automatic(draft)) runtime().validate(draft.definition());
      ObjectNode snapshot = ((ObjectNode) draft.definition()).deepCopy()
          .put("version", pointer.next()).put("status", "PUBLISHED").put("enabled", true);
      db.update("""
          INSERT INTO feature_governance_version (code,version,definition,content_hash,review_id,published_by)
          VALUES (?,?,?,?,?,?)
          """, draft.code(), pointer.next(), snapshot.toString(), hash(snapshot), id, actor);
      db.update("UPDATE feature_governance_definition SET active_version=?,next_version=?,enabled=TRUE WHERE code=?",
          pointer.next(), pointer.next() + 1, draft.code());
      audit(draft.code(), pointer.next(), actor, "PUBLISH", note);
    }
    String status = approve ? "PUBLISHED" : "REJECTED";
    db.update("UPDATE feature_governance_draft SET status=? WHERE id=?", status, draft.id());
    db.update("""
        UPDATE feature_governance_review SET status=?,reviewer_id=?,note=?,decided_at=CURRENT_TIMESTAMP(6) WHERE id=?
        """, status, actor, note, id);
    return reviewById(id, false);
  }

  @Transactional
  Version changeActive(String actor, String rawCode, JsonNode data, boolean rollback) {
    String code = featureCode(rawCode);
    lockCatalog();
    Pointer pointer = pointer(code, true);
    if (!Objects.equals(pointer.active(), positiveInteger(data, "expectedVersion"))) throw conflict("当前版本已变化。");
    String note = text(data, "note", 1000);
    int target = rollback ? positiveInteger(data, "version") : pointer.active();
    Version candidate = versionById(code, target);
    verifyDependents(code, rollback ? target : null);
    if (rollback) {
      verifyDependencies(code, candidate.definition(), new HashSet<>());
      if ("AUTO".equals(candidate.definition().path("recognitionMode").asText())) runtime().validate(candidate.definition());
    }
    db.update("UPDATE feature_governance_definition SET active_version=?,enabled=? WHERE code=?", target, rollback, code);
    audit(code, target, actor, rollback ? "ROLLBACK" : "DISABLE", note);
    return versionById(code, target);
  }

  private void ready(Draft draft) {
    if (automatic(draft)) {
      if (!"TESTED".equals(draft.status())) throw conflict("请通过当前版本的正反例测试。");
      assertPassingSuite(draft);
    } else if (!"VALIDATED".equals(draft.status())) {
      throw conflict("请先校验草稿。");
    }
  }

  private void assertPassingSuite(Draft draft) {
    List<TestRow> records = db.query("""
        SELECT * FROM feature_governance_test WHERE draft_id=? AND revision=? AND content_hash=? AND status='PASSED'
        """, this::test, draft.id(), draft.revision(), draft.contentHash());
    if (records.stream().noneMatch(record -> {
      Set<String> polarities = new HashSet<>();
      record.report().path("polarities").forEach(value -> polarities.add(value.asText()));
      return polarities.containsAll(Set.of("POSITIVE", "NEGATIVE"))
          && record.report().path("independentModels").asBoolean();
    })) throw conflict("没有与当前草稿版本对应的正反例测试记录。");
  }

  private void verifyDependencies(String currentCode, JsonNode definition, Set<String> visiting) {
    if (!visiting.add(currentCode)) throw conflict("加工特征存在循环依赖。");
    try {
      for (JsonNode dependency : definition.path("execution").path("dependencies")) {
        String code = dependency.path("code").asText();
        if (visiting.contains(code)) throw conflict("加工特征存在循环依赖。");
        List<Pointer> targets = db.query("""
            SELECT active_version,next_version,enabled FROM feature_governance_definition WHERE code=?
            """, this::pointerRow, code);
        Pointer target = targets.isEmpty() ? null : targets.get(0);
        boolean unavailable = target == null || !target.enabled() || target.active() == null
            || dependency.has("version") && !Objects.equals(dependency.path("version").asInt(), target.active());
        if (unavailable) {
          if (dependency.path("optional").asBoolean()) continue;
          throw conflict("依赖特征未启用或版本不匹配。");
        }
        verifyDependencies(code, versionById(code, target.active()).definition(), visiting);
      }
    } finally {
      visiting.remove(currentCode);
    }
  }

  private void verifyDependents(String code, Integer targetVersion) {
    var active = db.query(VERSIONS + " WHERE d.enabled AND v.version=d.active_version AND d.code<>?", this::version, code);
    for (Version version : active) {
      for (JsonNode dependency : version.definition().path("execution").path("dependencies")) {
        if (code.equals(dependency.path("code").asText()) && !dependency.path("optional").asBoolean()
            && (targetVersion == null || dependency.has("version") && dependency.path("version").asInt() != targetVersion)) {
          throw conflict("其他启用中的特征依赖当前版本，不能直接切换。");
        }
      }
    }
  }

  private void lockCatalog() {
    db.queryForObject("SELECT id FROM feature_governance_catalog_lock WHERE id=1 FOR UPDATE", Integer.class);
  }

  private ObjectNode definition(JsonNode input) {
    if (!input.isObject() || input.toString().getBytes(StandardCharsets.UTF_8).length > 131_072) invalid("定义格式或大小无效。");
    ObjectNode definition = json.createObjectNode();
    for (String field : FIELDS) if (input.has(field)) definition.set(field, input.get(field));
    featureCode(definition.path("code").asText());
    text(definition, "name", 80);
    if (!definition.path("type").asText().matches("[a-z][a-z0-9_]{0,79}")) invalid("特征类型编码无效。");
    String mode = text(definition, "recognitionMode", 32);
    if (!Set.of("AUTO", "EVIDENCE_REQUIRED", "MANUAL_REFERENCE").contains(mode)) invalid("识别模式无效。");
    rows(definition, "roles");
    rows(definition, "outputs");
    if (definition.has("config") && !definition.get("config").isObject()) invalid("参数需为 JSON 对象。");
    JsonNode execution = definition.path("execution");
    if (definition.has("execution") && !execution.isObject()) invalid("执行配置需为 JSON 对象。");
    if (execution.has("dependencies")) {
      JsonNode dependencies = execution.path("dependencies");
      if (!dependencies.isArray() || dependencies.size() > 32) invalid("依赖列表无效。");
      Set<String> codes = new HashSet<>();
      for (JsonNode dependency : dependencies) {
        String code = featureCode(dependency.path("code").asText());
        if (!codes.add(code) || code.equals(definition.path("code").asText())
            || (dependency.has("optional") && !dependency.path("optional").isBoolean())
            || (dependency.has("implementation") && !"javascript".equals(dependency.path("implementation").asText()))) {
          invalid("依赖配置无效。");
        }
        if (dependency.has("version")) positiveInteger(dependency, "version");
      }
    }
    if (mode.equals("AUTO")) {
      String source = text(definition.path("algorithm"), "source", 65_536);
      if (source.getBytes(StandardCharsets.UTF_8).length > 65_536) invalid("算法超过 64 KiB。");
      definition.set("algorithm", json.createObjectNode().put("source", source).put("language", "javascript")
          .put("entry", "recognize").put("geometryApiVersion", "1.0").put("sourceHash", hash(source)));
    } else {
      definition.remove("algorithm");
    }
    return definition;
  }

  private static void rows(JsonNode definition, String field) {
    JsonNode array = definition.path(field);
    if (!array.isArray() || array.size() > 32) invalid("角色和输出须为有效的字段列表。");
    Set<String> keys = new HashSet<>();
    for (JsonNode row : array) {
      String key = row.path("key").asText();
      if (!key.matches("[A-Za-z][A-Za-z0-9_]{0,79}") || !keys.add(key)
          || Set.of("constructor", "prototype", "toJSON").contains(key)) invalid("角色或输出键无效。");
      if (field.equals("roles")) {
        JsonNode accepted = row.path("acceptedKinds");
        JsonNode min = row.path("minCount");
        JsonNode max = row.path("maxCount");
        if (!accepted.isArray() || accepted.isEmpty() || !min.isIntegralNumber() || !max.isIntegralNumber()
            || !min.canConvertToInt() || !max.canConvertToInt() || min.asInt() < 0
            || max.asInt() < min.asInt() || max.asInt() > 128
            || !Set.of("PRIMARY", "SUPPORT", "CHILD_REFERENCE").contains(row.path("ownership").asText())) {
          invalid("几何角色的面数、类型或归属配置无效。");
        }
        accepted.forEach(kind -> {
          if (!kind.isTextual() || !kind.asText().matches("[a-z][a-z0-9_]{0,31}")) invalid("曲面类型无效。");
        });
      } else if (!Set.of("number", "number[]", "string", "string[]", "boolean", "vector3", "vector3[]", "featureId", "featureId[]")
          .contains(row.path("type").asText())) {
        invalid("输出参数类型无效。");
      }
    }
  }

  private Draft editable(String actor, Draft draft, int revision) {
    if (!actor.equals(draft.ownerId())) throw missing();
    matchRevision(draft, revision);
    if (!EDITABLE.contains(draft.status())) throw conflict("当前状态不能修改。");
    return draft;
  }

  private static void matchRevision(Draft draft, int revision) {
    if (draft.revision() != revision) throw conflict("草稿已更新，请重新加载。");
  }

  private static void currentBase(Pointer pointer, Integer base) {
    if (!Objects.equals(pointer.active(), base)) throw conflict("基准版本已变化。");
  }

  private void audit(String code, int version, String actor, String action, String note) {
    db.update("INSERT INTO feature_governance_audit (code,version,actor_id,action,note) VALUES (?,?,?,?,?)",
        code, version, actor, action, note);
  }

  private Draft draftById(String id, boolean lock) {
    return exactly(db.query("SELECT * FROM feature_governance_draft WHERE id=?" + (lock ? " FOR UPDATE" : ""),
        this::draft, recordId(id)));
  }
  private Review reviewById(String id, boolean lock) {
    return exactly(db.query("SELECT * FROM feature_governance_review WHERE id=?" + (lock ? " FOR UPDATE" : ""),
        this::review, recordId(id)));
  }
  private SampleRow sampleById(String id) {
    return exactly(db.query("SELECT * FROM feature_governance_sample WHERE id=?", this::sample, recordId(id)));
  }
  private TestRow testById(String id) {
    return exactly(db.query("SELECT * FROM feature_governance_test WHERE id=?", this::test, recordId(id)));
  }
  private Version versionById(String code, int version) {
    return exactly(db.query(VERSIONS + " WHERE v.code=? AND v.version=?", this::version, code, version));
  }
  private Pointer pointer(String code, boolean lock) {
    return exactly(db.query("SELECT active_version,next_version,enabled FROM feature_governance_definition WHERE code=?"
        + (lock ? " FOR UPDATE" : ""), this::pointerRow, code));
  }

  private Draft draft(ResultSet rs, int index) throws SQLException {
    return new Draft(rs.getString("id"), rs.getString("code"), rs.getString("owner_id"),
        rs.getObject("base_version", Integer.class), rs.getInt("revision"), rs.getString("status"),
        readJson(rs.getString("definition")), rs.getString("content_hash"));
  }
  private Review review(ResultSet rs, int index) throws SQLException {
    return new Review(rs.getString("id"), rs.getString("draft_id"), rs.getInt("revision"),
        rs.getString("content_hash"), rs.getString("submitter_id"), rs.getString("reviewer_id"),
        rs.getString("status"), rs.getString("note"));
  }
  private Version version(ResultSet rs, int index) throws SQLException {
    return new Version(rs.getString("code"), rs.getInt("version"), readJson(rs.getString("definition")),
        rs.getString("content_hash"), rs.getString("published_by"), rs.getBoolean("active"), rs.getBoolean("enabled"));
  }
  private SampleRow sample(ResultSet rs, int index) throws SQLException {
    return new SampleRow(rs.getString("id"), rs.getString("code"), rs.getString("owner_id"),
        rs.getString("job_id"), rs.getString("polarity"), readJson(rs.getString("expected")), readJson(rs.getString("asset")));
  }
  private TestRow test(ResultSet rs, int index) throws SQLException {
    return new TestRow(rs.getString("id"), rs.getString("draft_id"), rs.getInt("revision"), rs.getString("content_hash"),
        rs.getString("owner_id"), rs.getString("status"), readJson(rs.getString("report")));
  }
  private Pointer pointerRow(ResultSet rs, int index) throws SQLException {
    return new Pointer(rs.getObject("active_version", Integer.class), rs.getInt("next_version"), rs.getBoolean("enabled"));
  }
  private Version withoutSource(Version version) {
    var stored = ((ObjectNode) version.definition()).deepCopy();
    if (stored.path("algorithm") instanceof ObjectNode algorithm) algorithm.remove("source");
    return new Version(version.code(), version.version(), stored, version.contentHash(),
        version.publishedBy(), version.active(), version.enabled());
  }

  private JsonNode readJson(String content) {
    if (content == null) return json.nullNode();
    try {
      return json.readTree(content);
    } catch (JsonProcessingException badDatabaseRecord) {
      throw new IllegalStateException("Invalid feature record", badDatabaseRecord);
    }
  }
  private String hash(JsonNode node) {
    return hash(canonical(node).toString());
  }
  private JsonNode canonical(JsonNode node) {
    if (node.isObject()) {
      ObjectNode object = json.createObjectNode();
      var fields = new ArrayList<String>();
      node.fieldNames().forEachRemaining(fields::add);
      fields.stream().sorted().forEach(field -> object.set(field, canonical(node.get(field))));
      return object;
    }
    if (node.isArray()) {
      var array = json.createArrayNode();
      node.forEach(value -> array.add(canonical(value)));
      return array;
    }
    return node;
  }
  private static String hash(String text) {
    try {
      return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(text.getBytes(StandardCharsets.UTF_8)));
    } catch (NoSuchAlgorithmException impossible) {
      throw new IllegalStateException(impossible);
    }
  }
  private FeatureRecognitionGateway runtime() {
    FeatureRecognitionGateway configured = gateway.getIfAvailable();
    if (configured == null) throw unavailable();
    return configured;
  }
  private static boolean automatic(Draft draft) {
    return "AUTO".equals(draft.definition().path("recognitionMode").asText());
  }
  private static <T> T exactly(List<T> values) {
    if (values.isEmpty()) throw missing();
    return values.get(0);
  }
  private static void affected(int count) {
    if (count != 1) throw conflict();
  }
  private static int expectedRevision(JsonNode data) {
    return positiveInteger(data, "expectedRevision");
  }
  private static int positiveInteger(JsonNode data, String field) {
    JsonNode value = data.path(field);
    if (!value.canConvertToInt() || !value.isIntegralNumber() || value.intValue() <= 0) invalid("无效的版本或修订号。");
    return value.intValue();
  }
  private static Integer optionalInteger(JsonNode data, String field) {
    return data.path(field).isNull() ? null : positiveInteger(data, field);
  }
  private static String text(JsonNode data, String field, int limit) {
    JsonNode value = data.path(field);
    if (!value.isTextual() || value.asText().isBlank() || value.asText().length() > limit) invalid("无效或缺少字段 " + field + "。");
    return value.asText();
  }
  private static String optionalNote(JsonNode data) {
    return !data.hasNonNull("note") || "".equals(data.path("note").asText()) ? null : text(data, "note", 1000);
  }
  private static String featureCode(String code) {
    if (!code.matches("[A-Z][A-Z0-9_]{0,79}")) invalid("特征编码无效。");
    return code;
  }
  private static String recordId(String id) {
    if (!id.matches("[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}")) throw missing();
    return id;
  }
  private static String id() {
    return UUID.randomUUID().toString();
  }
  private static ApiException unavailable() {
    return new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "FEATURE_RUNTIME_UNAVAILABLE", "正式几何和隔离识别服务未配置或无法验证回执。");
  }
  private static ApiException missing() {
    return new ApiException(HttpStatus.NOT_FOUND, "FEATURE_NOT_FOUND", "未找到可访问的记录。");
  }
  private static ApiException conflict() {
    return conflict("特征记录已变化，请重新加载。");
  }
  private static ApiException conflict(String message) {
    return new ApiException(HttpStatus.CONFLICT, "FEATURE_CONFLICT", message);
  }
  private static void forbidden(String message) {
    throw new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN", message);
  }
  private static void invalid(String message) {
    throw new ApiException(HttpStatus.UNPROCESSABLE_ENTITY, "INVALID_FEATURE_DEFINITION", message);
  }
}
