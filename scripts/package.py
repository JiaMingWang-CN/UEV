"""Build Claude Code, Antigravity, DeepSeek Harness, and portable Agent Skills archives from this single source tree."""
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

root = Path(__file__).resolve().parent.parent
dist = root / "dist"
dist.mkdir(parents=True, exist_ok=True)

meta = json.loads((root / ".claude-plugin" / "plugin.json").read_text(encoding="utf-8"))
version = meta["version"]

claude_zip = dist / f"uev-claude-{version}.zip"
agy_zip = dist / f"uev-antigravity-{version}.zip"
dsh_zip = dist / f"uev-dsh-{version}.zip"
portable_zip = dist / f"uev-portable-{version}.zip"

# Each archive ships what its host needs plus the shared docs and the self-check
# that can run without the rest of the source tree. tests/check.cjs skips the
# DSH suite and the Antigravity installer test when those files are absent.
claude_includes = [".claude-plugin", "plugin.json", "LICENSE", "hooks", "skills",
                   "tests/check.cjs", "tests/memory.cjs", "docs", "README.md"]
agy_includes = ["plugin.json", "hooks.json", "LICENSE", "README.md", "install.cjs",
                "hooks/gate.cjs", "hooks/core.cjs", "hooks/policy.cjs", "skills",
                "tests/check.cjs", "tests/memory.cjs", "docs"]
dsh_includes = ["package.json", "LICENSE", "README.md", "docs", "dsh", "skills",
                "hooks/core.cjs", "hooks/policy.cjs", "tests/dsh.mjs"]


def add_tree(z: ZipFile, items: list[str]) -> None:
    for item in items:
        target = root / item
        if target.is_file():
            z.write(target, item)
        elif target.is_dir():
            for p in sorted(target.rglob("*")):
                if p.is_file():
                    z.write(p, p.relative_to(root).as_posix())
        else:
            raise FileNotFoundError(f"missing archive input: {target}")


for zp, includes in ((claude_zip, claude_includes), (agy_zip, agy_includes), (dsh_zip, dsh_includes)):
    with ZipFile(zp, "w", compression=ZIP_DEFLATED) as z:
        add_tree(z, includes)

with ZipFile(portable_zip, "w", compression=ZIP_DEFLATED) as z:
    z.write(root / "install.cjs", "install.cjs")
    z.write(root / "LICENSE", "LICENSE")
    z.write(root / "docs" / "PORTABLE.md", "README.md")
    z.write(root / "docs" / "DSH.md", "DSH.md")
    add_tree(z, ["skills"])

for zp in (claude_zip, agy_zip, dsh_zip, portable_zip):
    with ZipFile(zp) as z:
        assert z.testzip() is None, f"corrupt archive: {zp}"
        skill_mds = [n for n in z.namelist() if n.endswith("/SKILL.md")]
        assert len(skill_mds) == 3, f"expected 3 SKILL.md in {zp}, got {skill_mds}"
        for script in ("skills/execute/scripts/recall.cjs", "skills/understand/scripts/memory.cjs",
                       "skills/understand/scripts/history.cjs"):
            assert script in z.namelist(), f"missing {script} in {zp}"
        print(zp.name, *z.namelist())

with ZipFile(agy_zip) as z:
    names = set(z.namelist())
    for required in ("plugin.json", "hooks.json", "hooks/gate.cjs", "hooks/core.cjs", "hooks/policy.cjs"):
        assert required in names, f"missing {required} in {agy_zip}"
    assert "hooks/hooks.json" not in names, f"unexpected hooks/hooks.json in {agy_zip}"
    json.loads(z.read("hooks.json").decode("utf-8"))
    json.loads(z.read("plugin.json").decode("utf-8"))

for zp in (claude_zip, agy_zip, dsh_zip):
    with ZipFile(zp) as z:
        names = set(z.namelist())
        for required in ("README.md", "LICENSE", "docs/DSH.md", "docs/DSH.zh.md", "docs/PORTABLE.md"):
            assert required in names, f"missing {required} in {zp}"

with ZipFile(dsh_zip) as z:
    names = set(z.namelist())
    for required in ("package.json", "dsh/index.js", "dsh/lib/checker.js", "dsh/lib/skills.js", "dsh/lib/context.js",
                     "dsh/cordis.patch.yml", "dsh/icon.svg", "dsh/locale/en.json", "dsh/locale/zh.json",
                     "hooks/core.cjs", "hooks/policy.cjs", "skills/verify/scripts/check.cjs",
                     "skills/understand/references/defaults.md", "tests/dsh.mjs"):
        assert required in names, f"missing {required} in {dsh_zip}"
    manifest = json.loads(z.read("package.json").decode("utf-8"))
    assert manifest["name"] == "uev-dsh", manifest["name"]
    assert manifest["version"] == version, (manifest["version"], version)
    assert manifest["dsh"]["bundle"]["patch"] == "./dsh/cordis.patch.yml"
    assert manifest["engines"]["dsh"], "DSH engines range missing"
    for locale in ("en", "zh"):
        meta_doc = json.loads(z.read(f"dsh/locale/{locale}.json").decode("utf-8"))["meta"]
        assert meta_doc["title"] and meta_doc["description"]
        detail = meta_doc.get("detail")
        assert detail and detail in names, f"locale {locale} detail must be packaged: {detail!r}"
    assert json.loads(z.read("package.json").decode("utf-8"))["files"].count("docs") == 1

with ZipFile(claude_zip) as a, ZipFile(agy_zip) as b, ZipFile(dsh_zip) as c, ZipFile(portable_zip) as d:
    skill_paths = [n for n in a.namelist() if n.startswith("skills/")]
    assert all(a.read(p) == b.read(p) == c.read(p) == d.read(p) for p in skill_paths), "skills/ mismatch between archives"
    shared_hooks = [n for n in a.namelist() if n.startswith("hooks/") and n.endswith(("core.cjs", "policy.cjs"))]
    assert len(shared_hooks) == 2, shared_hooks
    assert all(a.read(p) == b.read(p) == c.read(p) for p in shared_hooks), "shared hooks mismatch between archives"
    print(f"Verified {len(skill_paths)} shared skill files and {len(shared_hooks)} hook modules match identically across archives.")
