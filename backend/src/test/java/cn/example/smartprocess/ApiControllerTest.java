package cn.example.smartprocess;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import static org.mockito.Mockito.*;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
@WebMvcTest(ApiController.class) @ActiveProfiles("test") class ApiControllerTest {
 @Autowired MockMvc mvc; @MockBean JdbcTemplate db;
 @Test void plannerCannotWrite() throws Exception { mvc.perform(post("/api/v1/demo/writes").header("X-Demo-Role","planner").contentType("application/json").content("{\"note\":\"test\"}")).andExpect(status().isForbidden()).andExpect(jsonPath("$.error.code").value("FORBIDDEN")).andExpect(jsonPath("$.requestId").exists()); verifyNoInteractions(db); }
 @Test void maintainerCanWrite() throws Exception { mvc.perform(post("/api/v1/demo/writes").header("X-Demo-Role","maintainer").contentType("application/json").content("{\"note\":\"test\"}")).andExpect(status().isOk()); verify(db).update("INSERT INTO demo_write(note) VALUES (?)","test"); }
 @Test void validationIncludesField() throws Exception {mvc.perform(post("/api/v1/demo/writes").header("X-Demo-Role","maintainer").contentType("application/json").content("{\"note\":\"\"}")).andExpect(status().isUnprocessableEntity()).andExpect(jsonPath("$.error.fields[0].field").value("note"));}
 @Test void aiFailureIsDeterministic() throws Exception {mvc.perform(post("/api/v1/demo/ai").header("X-Demo-Role","planner").contentType("application/json").content("{\"note\":\"FAIL\"}")).andExpect(status().isBadGateway()).andExpect(jsonPath("$.error.code").value("SIMULATED_AI_FAILURE"));}
}
