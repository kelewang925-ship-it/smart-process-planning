package cn.example.smartprocess;
import java.io.IOException;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.*;
@RestController class ContractController {
 @GetMapping(value="/api/v1/openapi.yaml",produces="application/yaml") public byte[] contract() throws IOException {return new ClassPathResource("openapi.yaml").getContentAsByteArray();}
}
