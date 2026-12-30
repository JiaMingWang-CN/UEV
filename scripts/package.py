"""Build Claude Code plugin and portable Agent Skills archives from this single source tree."""
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

root = Path(__file__).resolve().parent.parent
dist = root / "dist"
dist.mkdir(parents=True, exist_ok=True)

meta = json.loads((root / ".claude-plugin" / "plugin.json").read_text(encoding="utf-8"))
version = meta["version"]

claude_zip = dist / f"uev-claude-{version}.zip"
portable_zip = dist / f"uev-portable-{version}.zip"

claude_includes = [".claude-plugin", "plugin.json", "LICENSE", "hooks", "skills", "tests", "README.md"]
with ZipFile(claude_zip, "w", compression=ZIP_DEFLATED) as z:
    for item in claude_includes:
        target = root / item
        if target.is_file():
            z.write(target, item)
        elif target.is_dir():
            for p in sorted(target.rglob("*")):
                if p.is_file():
                    z.write(p, p.relative_to(root).as_posix())

with ZipFile(portable_zip, "w", compression=ZIP_DEFLATED) as z:
    z.write(root / "install.cjs", "install.cjs")
    z.write(root / "LICENSE", "LICENSE")
    z.write(root / "docs" / "PORTABLE.md", "README.md")
    for p in sorted((root / "skills").rglob("*")):
        if p.is_file():
            z.write(p, p.relative_to(root).as_posix())

for zp in (claude_zip, portable_zip):
    with ZipFile(zp) as z:
        assert z.testzip() is None, f"corrupt archive: {zp}"
        skill_mds = [n for n in z.namelist() if n.endswith("/SKILL.md")]
        assert len(skill_mds) == 3, f"expected 3 SKILL.md in {zp}, got {skill_mds}"
        print(zp.name, *z.namelist())

with ZipFile(claude_zip) as a, ZipFile(portable_zip) as b:
    skill_paths = [n for n in a.namelist() if n.startswith("skills/")]
    assert all(a.read(p) == b.read(p) for p in skill_paths), "skills/ mismatch between archives"
    print(f"Verified {len(skill_paths)} shared files match identically.")
