package cn.example.smartprocess;
import java.util.*;
import org.springframework.http.*;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.*;
class ApiException extends RuntimeException { final HttpStatus status; final String code; ApiException(HttpStatus status,String code,String message){super(message);this.status=status;this.code=code;} }
@RestControllerAdvice class Errors {
  private ResponseEntity<?> response(HttpStatus status,String code,String message,Object fields) { var error=new LinkedHashMap<String,Object>(); error.put("code",code); error.put("message",message); if(fields!=null) error.put("fields",fields); return ResponseEntity.status(status).body(Map.of("error",error,"requestId",UUID.randomUUID().toString())); }
  @ExceptionHandler(ApiException.class) ResponseEntity<?> api(ApiException e){return response(e.status,e.code,e.getMessage(),null);}
  @ExceptionHandler(MethodArgumentNotValidException.class) ResponseEntity<?> validation(MethodArgumentNotValidException e){return response(HttpStatus.UNPROCESSABLE_ENTITY,"VALIDATION_FAILED","请检查输入",e.getBindingResult().getFieldErrors().stream().map(f->Map.of("field",f.getField(),"message",Objects.toString(f.getDefaultMessage(),"无效"))).toList());}
  @ExceptionHandler(Exception.class) ResponseEntity<?> other(Exception e){return response(HttpStatus.INTERNAL_SERVER_ERROR,"INTERNAL_ERROR","服务暂不可用",null);}
}
