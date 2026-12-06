package cn.example.smartprocess;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.List;

/**
 * Deployment-owned adapter to the isolated recognition service and immutable CAD assets.
 * Implementations must check actor access to the CAD job and return no fabricated test evidence.
 */
public interface FeatureRecognitionGateway {
  record Sample(String id, String polarity, JsonNode asset, JsonNode expected) {}
  record TestReport(boolean passed, JsonNode evidence) {}

  JsonNode schema();

  void validate(JsonNode definition);

  JsonNode pinSample(String actorId, String jobId, JsonNode expected);

  TestReport run(String actorId, JsonNode definition, List<Sample> samples);
}
