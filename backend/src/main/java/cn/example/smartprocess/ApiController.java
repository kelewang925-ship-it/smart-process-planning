package cn.example.smartprocess;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.util.*;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;

@RestController @RequestMapping("/api/v1") @Profile({"dev", "test"})
public class ApiController {
  private final JdbcTemplate db;
  public ApiController(JdbcTemplate db) { this.db = db; }
  private Map<String,Object> identity(String role) {
    if (!List.of("planner", "maintainer").contains(role)) throw new ApiException(HttpStatus.UNAUTHORIZED, "UNAUTHENTICATED", "请选择开发演示账号");
    boolean maintainer = role.equals("maintainer");
    return Map.of("person", Map.of("id", role, "name", maintainer ? "模拟维护人员" : "模拟工艺员", "role", role), "allowedActions", maintainer ? List.of("demo.write", "workflow.edit", "knowledge.review", "rule.write", "resource.write") : List.of("task.create", "task.read", "task.operate"), "accessScope", maintainer ? "模拟全局范围" : "模拟本人任务", "simulated", true);
  }
  @GetMapping("/auth/me") public Map<String,Object> me(@RequestHeader(value="X-Demo-Role", defaultValue="") String role) { return identity(role); }
  public record WriteRequest(@NotBlank(message="请输入演示内容") @Size(max=120, message="最多 120 个字符") String note) {}
  @PostMapping("/demo/writes") public Map<String,Object> write(@RequestHeader(value="X-Demo-Role", defaultValue="") String role, @Valid @RequestBody WriteRequest input) {
    var user = identity(role);
    if (!((List<?>)user.get("allowedActions")).contains("demo.write")) throw new ApiException(HttpStatus.FORBIDDEN, "FORBIDDEN", "当前账号没有演示写入权限");
    db.update("INSERT INTO demo_write(note) VALUES (?)", input.note());
    return Map.of("simulated", true, "message", "演示记录已写入");
  }
  @GetMapping("/demo/writes/count") public Map<String,Object> count(@RequestHeader(value="X-Demo-Role", defaultValue="") String role) { identity(role); return Map.of("count", Objects.requireNonNull(db.queryForObject("SELECT COUNT(*) FROM demo_write", Long.class)), "simulated", true); }
  @PostMapping("/demo/ai") public Map<String,Object> ai(@RequestHeader(value="X-Demo-Role", defaultValue="") String role, @Valid @RequestBody WriteRequest input) {
    identity(role); if (input.note().equals("FAIL")) throw new ApiException(HttpStatus.BAD_GATEWAY, "SIMULATED_AI_FAILURE", "模拟 AI 调用失败，可重试");
    return Map.of("source", "SIMULATED", "result", "演示输入已接收；实际判断需接入厂内 AI", "input", input.note());
  }
}
