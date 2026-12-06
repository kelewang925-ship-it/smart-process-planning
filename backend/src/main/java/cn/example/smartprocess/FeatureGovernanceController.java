package cn.example.smartprocess;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.servlet.http.HttpServletRequest;
import java.security.Principal;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/feature-governance")
class FeatureGovernanceController {
  private final FeatureGovernanceService features;

  FeatureGovernanceController(FeatureGovernanceService features) {
    this.features = features;
  }

  @GetMapping
  Map<String, Object> index(HttpServletRequest request) {
    String actor = require(request, "feature.read");
    return features.index(actor, request.isUserInRole("feature.review.approve"),
        request.isUserInRole("feature.algorithm.read"));
  }

  @GetMapping("/schema")
  JsonNode schema(HttpServletRequest request) {
    require(request, "feature.read");
    return features.schema();
  }

  @GetMapping("/versions/{code}")
  List<FeatureGovernanceService.Version> versions(HttpServletRequest request, @PathVariable String code) {
    require(request, "feature.read");
    return features.versions(code, request.isUserInRole("feature.algorithm.read"));
  }

  @GetMapping("/scripts/{code}")
  FeatureGovernanceService.Script script(HttpServletRequest request, @PathVariable String code) {
    require(request, "feature.read");
    return features.script(require(request, "feature.algorithm.read"), code);
  }

  @PostMapping("/scripts/{code}")
  @ResponseStatus(HttpStatus.CREATED)
  FeatureGovernanceService.Draft editScript(HttpServletRequest request, @PathVariable String code, @RequestBody JsonNode body) {
    require(request, "feature.algorithm.read");
    require(request, "feature.draft.edit");
    return features.editScript(require(request, "feature.draft.create"), code, body);
  }

  @GetMapping("/recognition-plan")
  Map<String, Object> recognitionPlan(HttpServletRequest request) {
    require(request, "feature.plan.read");
    return features.recognitionPlan();
  }

  @PostMapping("/drafts")
  @ResponseStatus(HttpStatus.CREATED)
  FeatureGovernanceService.Draft create(HttpServletRequest request, @RequestBody JsonNode body) {
    return features.create(require(request, "feature.draft.create"), body);
  }

  @PatchMapping("/drafts/{id}")
  FeatureGovernanceService.Draft update(HttpServletRequest request, @PathVariable String id, @RequestBody JsonNode body) {
    return features.update(require(request, "feature.draft.edit"), id, body);
  }

  @PostMapping("/drafts/{id}/validate")
  FeatureGovernanceService.Draft validate(HttpServletRequest request, @PathVariable String id, @RequestBody JsonNode body) {
    return features.validate(require(request, "feature.draft.edit"), id, body);
  }

  @PostMapping("/samples")
  @ResponseStatus(HttpStatus.CREATED)
  FeatureGovernanceService.SampleRow sample(HttpServletRequest request, @RequestBody JsonNode body) {
    return features.registerSample(require(request, "feature.samples.confirm"), body);
  }

  @PostMapping("/drafts/{id}/tests")
  @ResponseStatus(HttpStatus.ACCEPTED)
  FeatureGovernanceService.TestRow test(HttpServletRequest request, @PathVariable String id, @RequestBody JsonNode body) {
    return features.startTest(require(request, "feature.test.run"), id, body);
  }

  @GetMapping("/tests/{id}")
  FeatureGovernanceService.TestRow testResult(HttpServletRequest request, @PathVariable String id) {
    String actor = require(request, "feature.read");
    return features.testResult(actor, id, request.isUserInRole("feature.review.approve"));
  }

  @PostMapping("/drafts/{id}/submit")
  FeatureGovernanceService.Review submit(HttpServletRequest request, @PathVariable String id, @RequestBody JsonNode body) {
    return features.submit(require(request, "feature.review.submit"), id, body);
  }

  @PostMapping("/reviews/{id}/approve")
  FeatureGovernanceService.Review approve(HttpServletRequest request, @PathVariable String id, @RequestBody JsonNode body) {
    return features.decide(require(request, "feature.review.approve", "feature.publish"), id, body, true);
  }

  @PostMapping("/reviews/{id}/reject")
  FeatureGovernanceService.Review reject(HttpServletRequest request, @PathVariable String id, @RequestBody JsonNode body) {
    return features.decide(require(request, "feature.review.approve"), id, body, false);
  }

  @PostMapping("/versions/{code}/disable")
  FeatureGovernanceService.Version disable(HttpServletRequest request, @PathVariable String code, @RequestBody JsonNode body) {
    return features.changeActive(require(request, "feature.disable"), code, body, false);
  }

  @PostMapping("/versions/{code}/rollback")
  FeatureGovernanceService.Version rollback(HttpServletRequest request, @PathVariable String code, @RequestBody JsonNode body) {
    return features.changeActive(require(request, "feature.rollback"), code, body, true);
  }

  private static String require(HttpServletRequest request, String... permissions) {
    Principal principal = request.getUserPrincipal();
    if (principal == null || principal.getName() == null || principal.getName().isBlank() || principal.getName().length() > 160) {
      throw new ApiException(HttpStatus.UNAUTHORIZED, "UNAUTHENTICATED", "需要经过验证的正式账号。");
    }
    for (String permission : permissions) {
      if (!request.isUserInRole(permission)) {
        throw new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN", "当前账号没有该操作的权限。");
      }
    }
    return principal.getName();
  }
}
