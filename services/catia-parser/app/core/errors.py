"""解析服务的错误模型。

错误码是给 Java 主业务服务和调度中心看的契约，不能随意改名。
`retryable` 决定 TaskManager 是否重试，`recover_session` 决定是否需要回收
CATIA 会话（COM 引用失效、进程崩溃这类错误必须换会话再试）。
"""

from __future__ import annotations


class ParserError(RuntimeError):
    code = "PARSER_ERROR"
    retryable = False
    recover_session = False
    http_status = 500

    def __init__(self, message: str, *, detail: dict | None = None) -> None:
        super().__init__(message)
        self.message = message
        self.detail = detail or {}

    def to_dict(self) -> dict:
        return {
            "code": self.code,
            "message": self.message,
            "retryable": self.retryable,
            "detail": self.detail,
        }


class CatiaUnavailableError(ParserError):
    """拿不到 CATIA 会话：没装、没登录过、或实例已退出。"""

    code = "CATIA_SESSION_UNAVAILABLE"
    retryable = True
    recover_session = True
    http_status = 503


class DocumentOpenFailedError(ParserError):
    code = "DOCUMENT_OPEN_FAILED"
    http_status = 422


class NotPartDocumentError(ParserError):
    """CATProduct 装配或其它文档类型，阶段二不处理。"""

    code = "NOT_PART_DOCUMENT"
    http_status = 422


class WorkCopyFailedError(ParserError):
    code = "WORK_COPY_FAILED"
    http_status = 422


class SourceFileMissingError(ParserError):
    code = "SOURCE_FILE_MISSING"
    http_status = 404


class ExtractionFailedError(ParserError):
    code = "EXTRACTION_FAILED"


class JobTimeoutError(ParserError):
    code = "JOB_TIMEOUT"
    retryable = True
    recover_session = True
    http_status = 504


class JobCancelledError(ParserError):
    code = "JOB_CANCELLED"
    http_status = 409


class QueueFullError(ParserError):
    code = "QUEUE_FULL"
    http_status = 429


class SessionRecoveryError(ParserError):
    code = "SESSION_RECOVERY_FAILED"
    http_status = 503
