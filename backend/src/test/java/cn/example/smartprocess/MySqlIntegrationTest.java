package cn.example.smartprocess;
import static org.junit.jupiter.api.Assertions.*;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.http.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
@SpringBootTest(webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT) @ActiveProfiles("test")
@EnabledIfEnvironmentVariable(named="MYSQL_INTEGRATION",matches="true") class MySqlIntegrationTest {
 @Autowired TestRestTemplate http; @Autowired JdbcTemplate db; @LocalServerPort int port;
 @Test void authorizationEnforcedAgainstRealMysql() { long before=db.queryForObject("SELECT COUNT(*) FROM demo_write",Long.class); var headers=new HttpHeaders();headers.set("X-Demo-Role","planner");headers.setContentType(MediaType.APPLICATION_JSON);var body=Map.of("note","integration demo");String url="http://localhost:"+port+"/api/v1/demo/writes";assertEquals(HttpStatus.FORBIDDEN,http.postForEntity(url,new HttpEntity<>(body,headers),String.class).getStatusCode());assertEquals(before,db.queryForObject("SELECT COUNT(*) FROM demo_write",Long.class));headers.set("X-Demo-Role","maintainer");assertEquals(HttpStatus.OK,http.postForEntity(url,new HttpEntity<>(body,headers),String.class).getStatusCode());assertEquals(before+1,db.queryForObject("SELECT COUNT(*) FROM demo_write",Long.class)); }
}
