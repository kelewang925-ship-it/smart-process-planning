package cn.example.smartprocess;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpStatus;

@SpringBootTest
@EnabledIfEnvironmentVariable(named = "MYSQL_INTEGRATION", matches = "true")
class FeatureGovernanceMySqlTest {
  @Autowired FeatureGovernanceService features;
  @Autowired ObjectMapper json;

  @Test void reviewedVersionsAreFrozenAndActivePointerCanBeDisabledOrRolledBack() {
    String code = "TEST_" + UUID.randomUUID().toString().replace("-", "").toUpperCase();
    var draft = features.create("author", json.createObjectNode().set("definition", definition(code, "标准定义", false)));
    assertTrue(features.versions(code, true).isEmpty());
    assertEquals(HttpStatus.NOT_FOUND, assertThrows(ApiException.class,
        () -> features.update("different-author", draft.id(), revision(1))).status);
    assertEquals("VALIDATED", features.validate("author", draft.id(), revision(1)).status());
    var review = features.submit("author", draft.id(), revision(1));
    assertEquals(HttpStatus.FORBIDDEN, assertThrows(ApiException.class,
        () -> features.decide("author", review.id(), revision(1), true)).status);
    assertEquals("PUBLISHED", features.decide("reviewer", review.id(), revision(1), true).status());
    var published = features.versions(code, true).get(0);
    assertTrue(published.active());
    assertTrue(published.enabled());

    var revised = features.create("author", json.createObjectNode().set("definition", definition(code, "修订定义", false)));
    assertEquals(1, revised.baseVersion());
    assertEquals("VALIDATED", features.validate("author", revised.id(), revision(1)).status());
    var second = features.submit("author", revised.id(), revision(1));
    assertEquals("PUBLISHED", features.decide("reviewer", second.id(), revision(1), true).status());
    assertEquals("标准定义", features.versions(code, true).get(1).definition().path("name").asText());
    assertEquals(published.contentHash(), features.versions(code, true).get(1).contentHash());

    var disabled = features.changeActive("operator", code, json.createObjectNode()
        .put("expectedVersion", 2).put("note", "停用"), false);
    assertFalse(disabled.enabled());
    assertFalse(disabled.active());
    var releases = (java.util.Map<?, ?>) features.index("author", false, true).get("releases");
    assertEquals(new FeatureGovernanceService.Release(2, false), releases.get(code));
    var rolledBack = features.changeActive("operator", code, json.createObjectNode()
        .put("expectedVersion", 2).put("version", 1).put("note", "回滚"), true);
    assertTrue(rolledBack.enabled());
    assertEquals(published.contentHash(), rolledBack.contentHash());
  }

  @Test void automaticDefinitionCannotClaimValidationWithoutTheTrustedRuntime() {
    String code = "TEST_" + UUID.randomUUID().toString().replace("-", "").toUpperCase();
    var draft = features.create("author", json.createObjectNode().set("definition", definition(code, "自动定义", true)));
    assertEquals(HttpStatus.SERVICE_UNAVAILABLE, assertThrows(ApiException.class,
        () -> features.validate("author", draft.id(), revision(1))).status);
    assertEquals(HttpStatus.CONFLICT, assertThrows(ApiException.class,
        () -> features.submit("author", draft.id(), revision(1))).status);
    assertTrue(features.versions(code, true).isEmpty());
  }

  private ObjectNode definition(String code, String name, boolean automatic) {
    var node = json.createObjectNode().put("code", code).put("type", "fixture_feature").put("name", name)
        .put("recognitionMode", automatic ? "AUTO" : "MANUAL_REFERENCE");
    node.putArray("roles");
    node.putArray("outputs");
    if (automatic) node.putObject("algorithm").put("source", "function recognize(){return {candidates:[]};}");
    return node;
  }

  private ObjectNode revision(int number) {
    return json.createObjectNode().put("expectedRevision", number);
  }
}
