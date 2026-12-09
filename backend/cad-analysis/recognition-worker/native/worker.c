#include <inttypes.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/resource.h>
#include <time.h>

#include "quickjs.h"
#include "assets.h"

enum { INPUT_LIMIT = 4 * 1024 * 1024, SOURCE_LIMIT = 64 * 1024, OUTPUT_LIMIT = 256 * 1024,
       GUEST_MEMORY = 24 * 1024 * 1024, HOST_MEMORY = 64 * 1024 * 1024, STACK_LIMIT = 256 * 1024 };

typedef struct {
    uint64_t deadline;
    bool expired;
} CpuBudget;

static bool trace_enabled;
static uint64_t boot_time;

static uint64_t clock_us(clockid_t clock) {
    struct timespec now;
    if (clock_gettime(clock, &now) != 0) abort();
    return (uint64_t)now.tv_sec * 1000000 + now.tv_nsec / 1000;
}

static void trace(const char *stage) {
    if (!trace_enabled) return;
    struct rusage usage = {0};
    getrusage(RUSAGE_SELF, &usage);
    fprintf(stderr, "{\"stage\":\"%s\",\"timestampUs\":%" PRIu64 ",\"processCpuUs\":%" PRIu64
            ",\"threadCpuUs\":%" PRIu64 ",\"wallMs\":%.3f,\"peakRssBytes\":%ld}\n", stage,
            clock_us(CLOCK_REALTIME), clock_us(CLOCK_PROCESS_CPUTIME_ID), clock_us(CLOCK_THREAD_CPUTIME_ID),
            (clock_us(CLOCK_MONOTONIC) - boot_time) / 1000.0, usage.ru_maxrss * 1024L);
}

static int check_cpu(JSRuntime *runtime, void *opaque) {
    (void)runtime;
    CpuBudget *budget = opaque;
    if (clock_us(CLOCK_THREAD_CPUTIME_ID) >= budget->deadline) budget->expired = true;
    return budget->expired;
}

static const char *error_status(JSContext *context, JSValue error, CpuBudget *budget) {
    const char *status = "ENGINE_ERROR";
    if (!budget->expired && JS_IsObject(error)) {
        JSValue message = JS_GetPropertyStr(context, error, "message");
        if (JS_IsString(message)) {
            const char *text = JS_ToCString(context, message);
            if (text && (!strcmp(text, "out of memory") || !strcmp(text, "stack overflow"))) status = "RESOURCE_LIMIT";
            if (text) JS_FreeCString(context, text);
        }
        JS_FreeValue(context, message);
    }
    JS_FreeValue(context, error);
    return budget->expired ? "TIMEOUT" : status;
}

static char *compile_text(const char *source, size_t length) {
    size_t capacity = sizeof(guest_source) + length + 16;
    char *script = malloc(capacity);
    if (script) snprintf(script, capacity, "[(%s),\n(%.*s\n)]", guest_source, (int)length, source);
    return script;
}

static const char *read_guest_output(JSContext *context, JSValue promise, CpuBudget *budget, char **output) {
    if (JS_IsException(promise)) return error_status(context, JS_GetException(context), budget);
    JSRuntime *runtime = JS_GetRuntime(context);
    for (int count = 0; count < 128 && JS_IsJobPending(runtime); ++count) {
        JSContext *pending_context = NULL;
        if (JS_ExecutePendingJob(runtime, &pending_context) < 0) {
            return error_status(pending_context, JS_GetException(pending_context), budget);
        }
    }
    trace("pending_jobs_executed");
    if (check_cpu(runtime, budget)) return "TIMEOUT";
    JSPromiseStateEnum state = JS_PromiseState(context, promise);
    if (state == JS_PROMISE_PENDING) return "RESOURCE_LIMIT";
    if (state == JS_PROMISE_REJECTED) return error_status(context, JS_PromiseResult(context, promise), budget);
    if (state != JS_PROMISE_FULFILLED) return "ENGINE_ERROR";
    JSValue value = JS_PromiseResult(context, promise);
    size_t length;
    const char *result = JS_IsString(value) ? JS_ToCStringLen(context, &length, value) : NULL;
    const char *status = "ENGINE_ERROR";
    if (result) {
        if (length > OUTPUT_LIMIT || memchr(result, '\0', length)) {
            status = "INVALID_OUTPUT";
        } else {
            *output = strndup(result, length);
            status = *output ? NULL : "RESOURCE_LIMIT";
        }
        JS_FreeCString(context, result);
    }
    JS_FreeValue(context, value);
    trace("guest_output_read");
    return status;
}

static const char *evaluate(JSContext *guest, const char *script, const char *input, size_t input_length,
                            CpuBudget *budget, char **output) {
    JSValue functions = JS_Eval(guest, script, strlen(script), "recognition.js", JS_EVAL_TYPE_GLOBAL | JS_EVAL_FLAG_STRICT);
    trace("source_compiled");
    if (JS_IsException(functions)) return error_status(guest, JS_GetException(guest), budget);
    JSValue wrapper = JS_GetPropertyUint32(guest, functions, 0);
    JSValue arguments[] = {JS_NewStringLen(guest, input, input_length), JS_GetPropertyUint32(guest, functions, 1)};
    const char *status;
    if (JS_IsException(arguments[0])) {
        status = error_status(guest, JS_GetException(guest), budget);
    } else {
        JSValue promise = JS_Call(guest, wrapper, JS_UNDEFINED, 2, arguments);
        trace("guest_evaluated");
        status = read_guest_output(guest, promise, budget, output);
        JS_FreeValue(guest, promise);
    }
    JS_FreeValue(guest, arguments[0]);
    JS_FreeValue(guest, arguments[1]);
    JS_FreeValue(guest, wrapper);
    JS_FreeValue(guest, functions);
    return status;
}

static const char *run_guest(const char *script, const char *input, size_t input_length, uint32_t milliseconds, char **output) {
    JSRuntime *runtime = JS_NewRuntime();
    if (!runtime) return "RESOURCE_LIMIT";
    JS_SetMemoryLimit(runtime, GUEST_MEMORY);
    JS_SetMaxStackSize(runtime, STACK_LIMIT);
    JSContext *guest = JS_NewContext(runtime);
    const char *status = "RESOURCE_LIMIT";
    if (guest) {
        trace("guest_runtime_ready");
        CpuBudget budget = {.deadline = clock_us(CLOCK_THREAD_CPUTIME_ID) + milliseconds * 1000U};
        JS_SetInterruptHandler(runtime, check_cpu, &budget);
        status = evaluate(guest, script, input, input_length, &budget, output);
        if (check_cpu(runtime, &budget)) status = "TIMEOUT";
        JS_FreeContext(guest);
    }
    JS_FreeRuntime(runtime);
    return status;
}

static JSValue worker_input(JSContext *host, JSValue request) {
    JSValue payload = JS_NewObject(host);
    if (JS_IsException(payload)) return payload;
    const char *fields[] = {"config", "upstream", "measurements"};
    for (size_t i = 0; i < sizeof(fields) / sizeof(fields[0]); ++i) {
        JSValue field = JS_GetPropertyStr(host, request, fields[i]);
        if (JS_IsException(field) || JS_SetPropertyStr(host, payload, fields[i], field) < 0) goto failed;
    }
    JSValue input = JS_JSONStringify(host, payload, JS_UNDEFINED, JS_UNDEFINED);
    JS_FreeValue(host, payload);
    return input;
failed:
    JS_FreeValue(host, payload);
    return JS_EXCEPTION;
}

static JSValue serialize_geometry(JSContext *host, JSValue request) {
    JSValue geometry = JS_GetPropertyStr(host, request, "geometry");
    JSValue serialized = JS_IsException(geometry) ? geometry
        : JS_JSONStringify(host, geometry, JS_UNDEFINED, JS_UNDEFINED);
    JS_FreeValue(host, geometry);
    return serialized;
}

static const char *run_with_geometry(JSContext *host, const char *script, JSValue request, JSValue geometry,
                                     uint32_t milliseconds, char **output) {
    JSValue fields = worker_input(host, request);
    size_t geometry_length = 0, fields_length = 0;
    const char *geometry_text = JS_IsString(geometry) ? JS_ToCStringLen(host, &geometry_length, geometry) : NULL;
    const char *fields_text = JS_IsString(fields) ? JS_ToCStringLen(host, &fields_length, fields) : NULL;
    const char *status = "INVALID_INPUT";
    if (geometry_text && fields_text && fields_length >= 2 && geometry_length <= INPUT_LIMIT && fields_length <= INPUT_LIMIT) {
        size_t capacity = geometry_length + fields_length + 16;
        char *input = malloc(capacity);
        status = "RESOURCE_LIMIT";
        if (input) {
            int length = fields_length == 2
                ? snprintf(input, capacity, "{\"geometry\":%s}", geometry_text)
                : snprintf(input, capacity, "{\"geometry\":%s,%s", geometry_text, fields_text + 1);
            if (length > 0 && (size_t)length < capacity) status = run_guest(script, input, length, milliseconds, output);
            free(input);
        }
    }
    if (geometry_text) JS_FreeCString(host, geometry_text);
    if (fields_text) JS_FreeCString(host, fields_text);
    JS_FreeValue(host, fields);
    return status;
}

static const char *recognize(JSContext *host, JSValue validator, JSValue request, JSValue geometry, char **output) {
    trace("request_received");
    JSValue source = JS_GetPropertyStr(host, request, "source");
    size_t length;
    const char *text = JS_IsString(source) ? JS_ToCStringLen(host, &length, source) : NULL;
    const char *status = "INVALID_SOURCE";
    char *script = NULL;
    if (text && length && length <= SOURCE_LIMIT && !memchr(text, '\0', length)) {
        JSValue valid = JS_Call(host, validator, JS_UNDEFINED, 1, &source);
        if (JS_IsException(valid)) JS_FreeValue(host, JS_GetException(host));
        if (JS_IsBool(valid) && JS_ToBool(host, valid)) script = compile_text(text, length);
        JS_FreeValue(host, valid);
    }
    if (text) JS_FreeCString(host, text);
    JS_FreeValue(host, source);
    if (!script) return status;
    trace("source_validated");

    JSValue cpu = JS_GetPropertyStr(host, request, "cpuMilliseconds");
    uint32_t milliseconds;
    status = "INVALID_INPUT";
    if (JS_IsNumber(cpu) && JS_ToUint32(host, &milliseconds, cpu) == 0 && milliseconds >= 1 && milliseconds <= 1000) {
        status = run_with_geometry(host, script, request, geometry, milliseconds, output);
    }
    JS_FreeValue(host, cpu);
    free(script);
    return status;
}

static void reply(const char *status, const char *output, uint32_t id) {
    if (!status && output) {
        size_t size = strlen(output);
        if (size > 1 && output[0] == '{' && output[size - 1] == '}') {
            if (id) printf("%.*s,\"id\":%" PRIu32 "}\n", (int)size - 1, output, id);
            else puts(output);
        } else {
            printf("{\"status\":\"ENGINE_ERROR\",\"id\":%" PRIu32 "}\n", id);
        }
    } else if (id) {
        printf("{\"status\":\"%s\",\"id\":%" PRIu32 "}\n", status, id);
    } else {
        printf("{\"status\":\"%s\"}\n", status);
    }
    fflush(stdout);
    trace("response_serialized");
}

static int process_frames(JSContext *host, JSValue validator) {
    char *line = malloc(INPUT_LIMIT + 1);
    if (!line) return 1;
    JSValue snapshot = JS_UNDEFINED;
    uint32_t size = 0;
    int byte;
    while ((byte = getchar_unlocked()) != EOF) {
        if (byte != '\n') {
            if (size == INPUT_LIMIT) break;
            line[size++] = (char)byte;
            continue;
        }
        line[size] = '\0';
        JSValue request = JS_ParseJSON(host, line, size, "frame.json");
        size = 0;
        if (JS_IsException(request) || !JS_IsObject(request)) {
            JS_FreeValue(host, request);
            reply("ENGINE_ERROR", NULL, 0);
            break;
        }
        JSValue operation = JS_GetPropertyStr(host, request, "op");
        const char *op = JS_IsString(operation) ? JS_ToCString(host, operation) : NULL;
        if (op && !strcmp(op, "init")) {
            JS_FreeValue(host, snapshot);
            snapshot = serialize_geometry(host, request);
            trace("snapshot_ready");
            reply(JS_IsException(snapshot) ? "INVALID_INPUT" : "READY", NULL, 0);
        } else {
            uint32_t id = 0;
            bool run = op && !strcmp(op, "run");
            JSValue geometry = run && !JS_IsUndefined(snapshot) ? JS_DupValue(host, snapshot)
                : serialize_geometry(host, request);
            if (run) {
                JSValue request_id = JS_GetPropertyStr(host, request, "id");
                if (JS_IsNumber(request_id)) JS_ToUint32(host, &id, request_id);
                JS_FreeValue(host, request_id);
            }
            char *output = NULL;
            const char *status = recognize(host, validator, request, geometry, &output);
            reply(status, output, id);
            free(output);
            JS_FreeValue(host, geometry);
        }
        if (op) JS_FreeCString(host, op);
        JS_FreeValue(host, operation);
        JS_FreeValue(host, request);
    }
    JS_FreeValue(host, snapshot);
    free(line);
    return 0;
}

int main(void) {
    const char *enabled = getenv("CAD_WORKER_TRACE");
    trace_enabled = enabled && !strcmp(enabled, "1");
    boot_time = clock_us(CLOCK_MONOTONIC);
    trace("worker_boot");
    JSRuntime *runtime = JS_NewRuntime();
    if (!runtime) return 1;
    JS_SetMemoryLimit(runtime, HOST_MEMORY);
    JS_SetMaxStackSize(runtime, STACK_LIMIT);
    JSContext *host = JS_NewContext(runtime);
    int result = 1;
    if (host) {
        JSValue validator = JS_Eval(host, (const char *)validator_source, sizeof(validator_source) - 1,
                                    "source-validator.js", JS_EVAL_TYPE_GLOBAL);
        if (JS_IsFunction(host, validator)) {
            trace("acorn_ready");
            result = process_frames(host, validator);
        }
        JS_FreeValue(host, validator);
        JS_FreeContext(host);
    }
    JS_FreeRuntime(runtime);
    trace("worker_exit");
    return result;
}
