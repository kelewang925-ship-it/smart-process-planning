"""Coordinate local Docker recognition slots across independent analysis processes."""

import errno
import os
from pathlib import Path
import re
from time import monotonic, sleep

if os.name == "nt":
    import msvcrt
else:
    import fcntl


WORKER_NAME = re.compile(r"cad-recognition-[a-f0-9]{32}\Z")


def _lock(stream):
    try:
        if os.name == "nt":
            msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError as error:
        if error.errno not in (errno.EACCES, errno.EAGAIN, errno.EDEADLK):
            raise
        return False
    return True


class ContainerLease:
    def __init__(self, stream, record):
        self.stream = stream
        self.record = record

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.stream.close()

    def reserve(self, name, *, confirmed=False):
        if not WORKER_NAME.fullmatch(name):
            raise ValueError("Invalid recognition container name")
        temporary = self.record.with_suffix(".tmp")
        with temporary.open("w", encoding="ascii") as stream:
            stream.write(f"{'created' if confirmed else 'pending'} {name}\n")
            stream.flush()
            os.fsync(stream.fileno())
        temporary.replace(self.record)

    def read(self):
        try:
            with self.record.open("rb") as stream:
                state = stream.read(100).decode("ascii").strip().split(" ")
        except FileNotFoundError:
            return None
        except UnicodeError as error:
            raise OSError("Invalid recognition slot record") from error
        if len(state) != 2 or state[0] not in ("pending", "created") or not WORKER_NAME.fullmatch(state[1]):
            raise OSError("Invalid recognition slot record")
        return state[1], state[0] == "created"

    def clear(self):
        self.record.unlink(missing_ok=True)


class ContainerSlots:
    def __init__(self, directory=None, *, count=2):
        self.directory = directory if directory is not None else Path(
            os.environ.get("CAD_FEATURE_SLOT_DIR") or Path.home() / ".smart-process-planning" / "recognition-slots-v1")
        self.count = count

    def acquire(self, timeout, recover, *, wait=True):
        deadline = monotonic() + timeout
        self.directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        while True:
            for index in range(self.count):
                stream = (self.directory / f"slot-{index}.lock").open("a+b", buffering=0)
                try:
                    if not _lock(stream):
                        stream.close()
                        continue
                    lease = ContainerLease(stream, self.directory / f"slot-{index}.owner")
                    record = lease.read()
                    if record is None:
                        return lease
                    if recover(*record, max(0.0, deadline - monotonic())):
                        lease.clear()
                        return lease
                    stream.close()
                except BaseException:
                    stream.close()
                    raise
            remaining = deadline - monotonic()
            if not wait or remaining <= 0:
                return None
            sleep(min(0.05, remaining))
