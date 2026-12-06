package cn.example.smartprocess;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

@WebMvcTest(FeatureGovernanceController.class)
class FeatureGovernanceControllerTest {
  @Autowired MockMvc mvc;
  @MockBean FeatureGovernanceService features;

  @Test void demoHeaderCannotAuthenticate() throws Exception {
    mvc.perform(get("/api/v1/feature-governance").header("X-Demo-Role", "maintainer"))
        .andExpect(status().isUnauthorized()).andExpect(jsonPath("$.error.code").value("UNAUTHENTICATED"));
    verifyNoInteractions(features);
  }

  @Test void approvalRequiresTheSeparatePublicationPermission() throws Exception {
    mvc.perform(post("/api/v1/feature-governance/reviews/id/approve")
        .with(actor("reviewer", "feature.review.approve"))
        .contentType("application/json").content("{\"expectedRevision\":1}"))
        .andExpect(status().isForbidden());
    verifyNoInteractions(features);
  }

  @Test void writeUsesTheTrustedPrincipalInsteadOfCallerSuppliedIdentity() throws Exception {
    mvc.perform(post("/api/v1/feature-governance/drafts")
        .with(actor("author", "feature.draft.create"))
        .contentType("application/json").content("{\"ownerId\":\"another-person\"}"))
        .andExpect(status().isCreated());
    verify(features).create(eq("author"), any());
  }

  @Test void runningTestsDoesNotAuthorizeHumanSampleConfirmation() throws Exception {
    mvc.perform(post("/api/v1/feature-governance/samples")
        .with(actor("tester", "feature.test.run")).contentType("application/json").content("{}"))
        .andExpect(status().isForbidden());
    verifyNoInteractions(features);
  }

  @Test void readingScriptByCodeRequiresSourcePermission() throws Exception {
    mvc.perform(get("/api/v1/feature-governance/scripts/SHAFT_FACE").with(actor("viewer", "feature.read")))
        .andExpect(status().isForbidden());
    verifyNoInteractions(features);
    mvc.perform(get("/api/v1/feature-governance/scripts/SHAFT_FACE")
        .with(actor("viewer", "feature.read", "feature.algorithm.read"))).andExpect(status().isOk());
    verify(features).script("viewer", "SHAFT_FACE");
  }

  @Test void savesAnEditByFeatureCodeWithTheTrustedPrincipal() throws Exception {
    mvc.perform(post("/api/v1/feature-governance/scripts/SHAFT_FACE")
        .with(actor("author", "feature.algorithm.read", "feature.draft.create", "feature.draft.edit"))
        .contentType("application/json").content("{\"currentHash\":\"previous\"}")).andExpect(status().isCreated());
    verify(features).editScript(eq("author"), eq("SHAFT_FACE"), any());
  }

  private static RequestPostProcessor actor(String name, String... roles) {
    return request -> {
      request.setUserPrincipal(() -> name);
      for (String role : roles) request.addUserRole(role);
      return request;
    };
  }
}
