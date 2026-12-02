from io import BytesIO
from pathlib import Path
import tarfile
import zipfile


ROOT = Path(__file__).resolve().parent
OUTPUT = ROOT.parent / "backend" / "target" / "agent-packages"
AGENTS = (
    ("解析助手", "cad-face-evidence"),
    ("工艺推理", "process-planning-evidence"),
    ("智能录入", "catalog-duplicate-search"),
)
HTTP_MODULE = "lib/smart-process-tools/http.mjs"


def add_module(archive, source, target, mode):
    data = source.read_bytes().replace(b"\r\n", b"\n")
    entry = tarfile.TarInfo(target)
    entry.mode = mode
    entry.size = len(data)
    archive.addfile(entry, BytesIO(data))


if __name__ == "__main__":
    OUTPUT.mkdir(parents=True, exist_ok=True)
    for directory, name in AGENTS:
        tool = f"{name}.mjs"
        with zipfile.ZipFile(OUTPUT / f"{name}-skill.zip", "w", zipfile.ZIP_DEFLATED) as archive:
            archive.write(ROOT / directory / "SKILL.md", f"{name}/SKILL.md")
        with tarfile.open(OUTPUT / f"{name}.tar.gz", "w:gz") as archive:
            add_module(archive, ROOT / directory / tool, f"bin/{tool}", 0o755)
            add_module(archive, ROOT / HTTP_MODULE, HTTP_MODULE, 0o644)
    print(OUTPUT)
