#!/usr/bin/env python3
"""Heto (印契云) 统一版本管理与上线发布工具（多 Agent / 多终端安全）。

完整规范与 SOP 见 docs/release-process.md；协作纪律见 AGENTS.md。

子命令:
  status    查看当前版本、未发布提交、发布锁状态与最近发布记录
  ship      一键发版上线（门禁校验 -> 升级版本/CHANGELOG -> 打 tag -> 部署核验 -> 推代码/tag 与 GitHub Release）
  rollback  基于临时 git worktree 将线上安全回滚至任意历史 tag，不污染当前工作区

设计保证:
  - 仓库级 flock 独占锁（位于 git common dir，跨 worktree 生效），同一时刻只允许一个发布；
  - 统一 SemVer（vMAJOR.MINOR.PATCH），自动同步前后端版本号、CHANGELOG.md 与发布记录；
  - 先部署核验，再 push 代码与 tag；部署失败自动回退本地未推送的 release commit 与 tag；
  - 精准推送本次 tag（绝不使用 git push --tags），发布记录不含任何敏感本机信息或密钥。
"""

from __future__ import annotations

import argparse
import fcntl
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

try:
    from zoneinfo import ZoneInfo
except ImportError:  # pragma: no cover
    ZoneInfo = None  # type: ignore

REPO = Path(__file__).resolve().parents[1]
RECORDS_DIR = REPO / "deployments" / "releases"
CHANGELOG_PATH = REPO / "CHANGELOG.md"
PYPROJECT_PATH = REPO / "backend" / "pyproject.toml"
BACKEND_MAIN_PATH = REPO / "backend" / "app" / "main.py"
FRONTEND_PKG_PATH = REPO / "frontend" / "package.json"

LOCK_NAME = "heto-release.lock"
TZ_NAME = "Asia/Shanghai"
VERIFY_UA = "heto-release/1.0"
SEMVER_RE = re.compile(r"^v(\d+)\.(\d+)\.(\d+)$")
RELEASE_ANCHOR = "<!-- release-anchor -->"


class ReleaseError(Exception):
    """可直接呈现给用户的发布错误。"""


class LockBusy(Exception):
    def __init__(self, holder: dict):
        super().__init__("release lock is busy")
        self.holder = holder


# ------------------------------------------------------------------ 基础工具

def now() -> datetime:
    if ZoneInfo is not None:
        try:
            return datetime.now(ZoneInfo(TZ_NAME))
        except Exception:
            pass
    return datetime.now(timezone(timedelta(hours=8)))


def load_deploy_env() -> dict[str, str]:
    """读取本机未入库的 .env.deploy.local（如存在），返回合并后的环境变量。"""
    env = os.environ.copy()
    local_file = REPO / ".env.deploy.local"
    if local_file.exists():
        for raw in local_file.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            env.setdefault(key.strip(), val.strip().strip('"').strip("'"))
    return env


def run_cmd(
    args: list[str],
    *,
    cwd: Path = REPO,
    env: dict[str, str] | None = None,
    capture: bool = False,
    check: bool = True,
) -> subprocess.CompletedProcess[str]:
    proc = subprocess.run(
        args,
        cwd=cwd,
        env=env,
        capture_output=capture,
        text=True,
    )
    if check and proc.returncode != 0:
        detail = ""
        if capture:
            detail = (proc.stderr or proc.stdout or "").strip()
        raise ReleaseError(f"命令执行失败 ({' '.join(args)}){': ' + detail if detail else ''}")
    return proc


def git(*args: str, cwd: Path = REPO, check: bool = True) -> str:
    proc = run_cmd(["git", *args], cwd=cwd, capture=True, check=check)
    return proc.stdout.strip()


def git_common_dir() -> Path:
    out = git("rev-parse", "--git-common-dir")
    p = Path(out)
    return p if p.is_absolute() else (REPO / p).resolve()


def has_origin() -> bool:
    remotes = git("remote").splitlines()
    return "origin" in remotes


# ------------------------------------------------------------------ 并发共享锁

class ReleaseLock:
    """基于 flock 的仓库级独占锁，进程异常退出后由内核自动释放，杜绝死锁。"""

    def __init__(self, path: Path, wait_seconds: int):
        self.path = path
        self.wait = max(0, wait_seconds)
        self.fd: int | None = None

    def _read_meta(self) -> dict:
        try:
            raw = self.path.read_text(encoding="utf-8").strip()
            return json.loads(raw) if raw else {}
        except Exception:
            return {}

    def _write_meta(self, meta: dict) -> None:
        assert self.fd is not None
        data = json.dumps(meta, ensure_ascii=False, indent=2).encode("utf-8")
        os.lseek(self.fd, 0, os.SEEK_SET)
        os.ftruncate(self.fd, 0)
        os.write(self.fd, data)
        os.fsync(self.fd)

    def acquire(self, meta: dict) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        fd = os.open(self.path, os.O_RDWR | os.O_CREAT, 0o644)
        deadline = time.time() + self.wait
        announced = False
        while True:
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except OSError:
                if time.time() >= deadline:
                    holder = self._read_meta()
                    os.close(fd)
                    raise LockBusy(holder)
                if not announced:
                    announced = True
                    holder = self._read_meta()
                    print(
                        f"⏳ 已有发布任务正在进行（目标={holder.get('target', '?')}，"
                        f"版本={holder.get('version', '?')}，PID={holder.get('pid', '?')}），"
                        f"最多等待 {self.wait}s ..."
                    )
                time.sleep(2)
        self.fd = fd
        self._write_meta(meta)

    def update(self, meta: dict) -> None:
        if self.fd is not None:
            self._write_meta(meta)

    def release(self) -> None:
        if self.fd is None:
            return
        try:
            self._write_meta({})
        except OSError:
            pass
        try:
            fcntl.flock(self.fd, fcntl.LOCK_UN)
        finally:
            os.close(self.fd)
            self.fd = None


def read_lock_status() -> dict:
    path = git_common_dir() / LOCK_NAME
    if not path.exists():
        return {"held": False, "meta": None}
    fd = os.open(path, os.O_RDWR)
    held = False
    meta = None
    try:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            fcntl.flock(fd, fcntl.LOCK_UN)
        except OSError:
            held = True
        raw = os.read(fd, 65536).decode("utf-8", errors="replace").strip()
        if raw:
            try:
                meta = json.loads(raw)
            except json.JSONDecodeError:
                meta = {"raw": raw}
    finally:
        os.close(fd)
    return {"held": held, "meta": meta if held else None}


# ------------------------------------------------------------------ 版本号与台账

def parse_semver(tag: str) -> tuple[int, int, int] | None:
    m = SEMVER_RE.match(tag.strip())
    if not m:
        return None
    return int(m.group(1)), int(m.group(2)), int(m.group(3))


def list_all_versions() -> list[str]:
    versions: set[str] = set()
    for t in git("tag", "--list", "v*", check=False).splitlines():
        if parse_semver(t):
            versions.add(t.strip())
    if RECORDS_DIR.exists():
        for f in RECORDS_DIR.glob("v*.json"):
            if parse_semver(f.stem):
                versions.add(f.stem)
    return sorted(versions, key=lambda v: parse_semver(v) or (0, 0, 0))


def latest_version_tag() -> str | None:
    versions = list_all_versions()
    return versions[-1] if versions else None


def read_current_code_versions() -> dict[str, str]:
    result: dict[str, str] = {}
    if PYPROJECT_PATH.exists():
        m = re.search(r'^version\s*=\s*"([^"]+)"', PYPROJECT_PATH.read_text(encoding="utf-8"), re.M)
        if m:
            result["backend_pyproject"] = m.group(1)
    if BACKEND_MAIN_PATH.exists():
        m = re.search(r'^APP_VERSION\s*=\s*"([^"]+)"', BACKEND_MAIN_PATH.read_text(encoding="utf-8"), re.M)
        if m:
            result["backend_main"] = m.group(1)
    if FRONTEND_PKG_PATH.exists():
        data = json.loads(FRONTEND_PKG_PATH.read_text(encoding="utf-8"))
        if "version" in data:
            result["frontend_package"] = str(data["version"])
    return result


def compute_next_version(bump: str | None, explicit: str | None) -> tuple[str, str | None]:
    existing = set(list_all_versions())
    latest = latest_version_tag()

    if explicit:
        tag = explicit if explicit.startswith("v") else f"v{explicit}"
        if not parse_semver(tag):
            raise ReleaseError(f"非法版本号 '{explicit}'，必须符合 SemVer 格式（例如 v1.0.1）")
        if tag in existing:
            raise ReleaseError(f"版本号 {tag} 已存在，版本号永不复用，请指定更高版本")
        if latest and (parse_semver(tag) or (0, 0, 0)) <= (parse_semver(latest) or (0, 0, 0)):
            raise ReleaseError(f"指定版本 {tag} 必须大于当前最新版本 {latest}")
        return tag, latest

    if not bump:
        raise ReleaseError("请通过 --bump patch|minor|major 或 --version vX.Y.Z 指定目标版本")

    major, minor, patch = parse_semver(latest) if latest else (0, 0, 0)
    if bump == "major":
        nxt = f"v{major + 1}.0.0"
    elif bump == "minor":
        nxt = f"v{major}.{minor + 1}.0"
    elif bump == "patch":
        nxt = f"v{major}.{minor}.{patch + 1}"
    else:
        raise ReleaseError(f"不支持的 bump 类型: {bump}")

    if nxt in existing:
        raise ReleaseError(f"计算出的版本号 {nxt} 已存在，请检查本地/远端 tag")
    return nxt, latest


def sync_version_files(version_num: str) -> list[Path]:
    """将新版本号同步写入后端与前端清单文件。"""
    changed: list[Path] = []

    py_text = PYPROJECT_PATH.read_text(encoding="utf-8")
    py_new, n = re.subn(r'^(version\s*=\s*")[^"]+(")', rf"\g<1>{version_num}\g<2>", py_text, count=1, flags=re.M)
    if n != 1:
        raise ReleaseError(f"未能在 {PYPROJECT_PATH} 中定位 version 字段")
    PYPROJECT_PATH.write_text(py_new, encoding="utf-8")
    changed.append(PYPROJECT_PATH)

    main_text = BACKEND_MAIN_PATH.read_text(encoding="utf-8")
    main_new, n = re.subn(
        r'^(APP_VERSION\s*=\s*")[^"]+(")',
        rf"\g<1>{version_num}\g<2>",
        main_text,
        count=1,
        flags=re.M,
    )
    if n != 1:
        raise ReleaseError(f"未能在 {BACKEND_MAIN_PATH} 中定位 APP_VERSION 常量")
    BACKEND_MAIN_PATH.write_text(main_new, encoding="utf-8")
    changed.append(BACKEND_MAIN_PATH)

    pkg_text = FRONTEND_PKG_PATH.read_text(encoding="utf-8")
    pkg_new, n = re.subn(r'^(\s*"version"\s*:\s*")[^"]+(")', rf"\g<1>{version_num}\g<2>", pkg_text, count=1, flags=re.M)
    if n != 1:
        raise ReleaseError(f"未能在 {FRONTEND_PKG_PATH} 中定位 version 字段")
    FRONTEND_PKG_PATH.write_text(pkg_new, encoding="utf-8")
    changed.append(FRONTEND_PKG_PATH)

    return changed


def collect_commits_since(prev_tag: str | None) -> list[dict[str, str]]:
    rev_range = f"{prev_tag}..HEAD" if prev_tag and git("rev-parse", "--verify", prev_tag, check=False) else "HEAD"
    raw = git("log", rev_range, "--no-merges", "--pretty=format:%h\t%s", check=False)
    commits: list[dict[str, str]] = []
    for line in raw.splitlines():
        if "\t" not in line:
            continue
        sha, subject = line.split("\t", 1)
        if subject.startswith("chore(release):"):
            continue
        commits.append({"sha": sha.strip(), "subject": subject.strip()})
    return commits


def build_release_notes(tag: str, target: str, note: str, commits: list[dict[str, str]]) -> str:
    lines: list[str] = []
    if note:
        lines.append(note.strip())
        lines.append("")

    groups: dict[str, list[dict[str, str]]] = {
        "新增功能": [],
        "问题修复": [],
        "文档与工程优化": [],
    }
    for c in commits:
        subj = c["subject"]
        lower = subj.lower()
        if lower.startswith("feat"):
            groups["新增功能"].append(c)
        elif lower.startswith("fix"):
            groups["问题修复"].append(c)
        else:
            groups["文档与工程优化"].append(c)

    has_group = False
    for title, items in groups.items():
        if not items:
            continue
        has_group = True
        lines.append(f"### {title}")
        for item in items:
            lines.append(f"- {item['subject']} (`{item['sha']}`)")
        lines.append("")

    if not has_group and not note:
        lines.append(f"- 发布版本 {tag}（部署目标：{target}）")
        lines.append("")

    return "\n".join(lines).strip()


def update_changelog(tag: str, date_str: str, notes_body: str) -> Path:
    section = f"## [{tag}] - {date_str}\n\n{notes_body}\n"
    if not CHANGELOG_PATH.exists():
        content = (
            "# 更新日志（Changelog）\n\n"
            "本文件记录印契云（Heto）的正式版本变更，遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/) 与语义化版本规范。\n\n"
            f"{RELEASE_ANCHOR}\n\n"
            f"{section}"
        )
        CHANGELOG_PATH.write_text(content, encoding="utf-8")
        return CHANGELOG_PATH

    raw = CHANGELOG_PATH.read_text(encoding="utf-8")
    if f"## [{tag}]" in raw:
        raise ReleaseError(f"CHANGELOG.md 中已存在 {tag} 记录")
    if RELEASE_ANCHOR in raw:
        updated = raw.replace(RELEASE_ANCHOR, f"{RELEASE_ANCHOR}\n\n{section.rstrip()}", 1)
    else:
        idx = raw.find("## [")
        if idx >= 0:
            updated = raw[:idx] + section + "\n" + raw[idx:]
        else:
            updated = raw.rstrip() + "\n\n" + section
    CHANGELOG_PATH.write_text(updated, encoding="utf-8")
    return CHANGELOG_PATH


def load_recent_records(limit: int = 8) -> list[dict]:
    if not RECORDS_DIR.exists():
        return []
    files = sorted(RECORDS_DIR.glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True)
    out: list[dict] = []
    for f in files[:limit]:
        try:
            out.append(json.loads(f.read_text(encoding="utf-8")))
        except Exception:
            pass
    return out


# ------------------------------------------------------------------ 校验与部署

def run_pre_release_checks(target: str, skip_tests: bool) -> dict[str, str]:
    checks: dict[str, str] = {}

    if target in ("backend", "all", "none"):
        py_bin = REPO / "backend" / ".venv" / "bin" / "python"
        py_exec = str(py_bin) if py_bin.exists() else sys.executable
        print("==> 校验后端语法（compileall）...")
        run_cmd([py_exec, "-m", "compileall", "-q", str(REPO / "backend" / "app")])
        checks["backend_compile"] = "passed"

        if target in ("backend", "all"):
            pytest_bin = REPO / "backend" / ".venv" / "bin" / "pytest"
            if skip_tests:
                print("⚠️  已按参数 --skip-tests 跳过后端 E2E 测试（将记入发布记录）")
                checks["backend_pytest"] = "skipped"
            elif pytest_bin.exists():
                print("==> 运行后端全链路 E2E 测试 ...")
                run_cmd([str(pytest_bin), "-q", "tests/test_full_e2e.py"], cwd=REPO / "backend")
                checks["backend_pytest"] = "passed"
            else:
                raise ReleaseError("未找到 backend/.venv/bin/pytest，请先安装后端依赖或显式传入 --skip-tests")

    if target in ("frontend", "all", "none"):
        print("==> 校验前端 TypeScript 类型与生产构建 ...")
        run_cmd(["npm", "run", "build"], cwd=REPO / "frontend")
        checks["frontend_build"] = "passed"

    return checks


def fetch_url_text(url: str, timeout: float = 10.0) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": VERIFY_UA})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8", errors="replace")


def verify_live_backend(health_url: str, expected_version: str | None) -> dict:
    last_err = ""
    for attempt in range(1, 7):
        try:
            data = json.loads(fetch_url_text(health_url, timeout=8.0))
            if data.get("status") == "ok":
                live_ver = data.get("version")
                if expected_version and live_ver and live_ver != expected_version:
                    last_err = f"线上返回版本 {live_ver} 与预期 {expected_version} 不一致"
                else:
                    return data
            else:
                last_err = f"健康接口返回异常: {data}"
        except Exception as exc:
            last_err = str(exc)
        if attempt < 6:
            time.sleep(2)
    raise ReleaseError(f"线上后端健康核验失败 ({health_url}): {last_err}")


def verify_live_frontend(web_url: str, dist_index: Path) -> str:
    m_local = re.search(r'assets/index-[^"\']+\.js', dist_index.read_text(encoding="utf-8"))
    expected_asset = m_local.group(0) if m_local else ""
    last_err = ""
    for attempt in range(1, 7):
        try:
            html = fetch_url_text(web_url, timeout=8.0)
            m_live = re.search(r'assets/index-[^"\']+\.js', html)
            live_asset = m_live.group(0) if m_live else ""
            if expected_asset and live_asset == expected_asset:
                return live_asset
            if not expected_asset and live_asset:
                return live_asset
            last_err = f"线上入口为 {live_asset or '未匹配'}，本地构建为 {expected_asset}"
        except Exception as exc:
            last_err = str(exc)
        if attempt < 6:
            time.sleep(2)
    raise ReleaseError(f"线上前端核验失败 ({web_url}): {last_err}")


def deploy_target(
    target: str,
    *,
    work_dir: Path,
    expected_version: str | None,
    skip_verify: bool,
) -> dict[str, str]:
    env = load_deploy_env()
    health_url = env.get("HETONG_API_HEALTH_URL", "https://api.heto.cc/health")
    web_url = env.get("HETONG_WEB_URL", "https://heto.cc")
    verified: dict[str, str] = {}

    # 严格顺序：先后端，后前端，确保接口先于静态包就绪
    if target in ("backend", "all"):
        print("==> [部署] 发布后端服务 ...")
        run_cmd(["bash", str(work_dir / "deploy" / "deploy-backend.sh")], cwd=work_dir, env=env)
        if not skip_verify:
            print(f"==> [核验] 检查后端健康接口 {health_url} ...")
            health = verify_live_backend(health_url, expected_version)
            verified["backend_health"] = f"ok (version={health.get('version', 'unknown')})"

    if target in ("frontend", "all"):
        print("==> [部署] 构建并发布前端静态站 ...")
        run_cmd(["bash", str(work_dir / "deploy" / "deploy-frontend.sh")], cwd=work_dir, env=env)
        if not skip_verify:
            print(f"==> [核验] 检查前端入口生效 {web_url} ...")
            asset = verify_live_frontend(web_url, work_dir / "frontend" / "dist" / "index.html")
            verified["frontend_asset"] = asset

    return verified


def push_and_create_github_release(
    branch: str,
    tag: str,
    notes_body: str,
    *,
    no_push: bool,
    no_gh_release: bool,
) -> dict[str, str]:
    published: dict[str, str] = {}
    if no_push:
        print("ℹ️  已指定 --no-push，跳过推送代码与 tag 至远端。")
        published["git_push"] = "skipped"
        return published

    if not has_origin():
        print("⚠️  当前仓库未配置 origin 远端，跳过推送。")
        published["git_push"] = "no_origin"
        return published

    print(f"==> 推送主分支 ({branch}) 与本次版本标签 ({tag}) 至 origin ...")
    run_cmd(["git", "push", "origin", branch])
    run_cmd(["git", "push", "origin", tag])
    published["git_push"] = f"origin/{branch} + {tag}"

    if no_gh_release:
        published["github_release"] = "skipped"
        return published

    if shutil.which("gh"):
        print(f"==> 创建 GitHub Release ({tag}) ...")
        proc = run_cmd(
            [
                "gh",
                "release",
                "create",
                tag,
                "--title",
                f"{tag} — 印契云 (Heto)",
                "--notes",
                notes_body,
            ],
            capture=True,
            check=False,
        )
        if proc.returncode == 0:
            published["github_release"] = proc.stdout.strip() or tag
        else:
            print(f"⚠️  GitHub Release 创建未成功（不影响代码和 tag 推送）：{proc.stderr.strip()}")
            published["github_release"] = "failed"
    else:
        published["github_release"] = "gh_not_installed"

    return published


# ------------------------------------------------------------------ 子命令实现

def cmd_status(args: argparse.Namespace) -> int:
    branch = git("rev-parse", "--abbrev-ref", "HEAD")
    head_sha = git("rev-parse", "--short", "HEAD")
    dirty_files = [line for line in git("status", "--porcelain", check=False).splitlines() if line.strip()]
    latest = latest_version_tag()
    commits = collect_commits_since(latest)
    lock = read_lock_status()
    code_versions = read_current_code_versions()
    records = load_recent_records(limit=5)

    live_backend: dict | None = None
    if args.online:
        env = load_deploy_env()
        health_url = env.get("HETONG_API_HEALTH_URL", "https://api.heto.cc/health")
        try:
            live_backend = json.loads(fetch_url_text(health_url, timeout=5.0))
        except Exception as exc:
            live_backend = {"error": str(exc)}

    payload = {
        "branch": branch,
        "head": head_sha,
        "dirty": bool(dirty_files),
        "dirty_count": len(dirty_files),
        "latest_tag": latest,
        "code_versions": code_versions,
        "unreleased_commits": commits,
        "lock": lock,
        "recent_records": records,
        "live_backend": live_backend,
    }

    if args.json:
        print(json.dumps(payload, ensure_ascii=False, indent=2))
        return 0

    print(f"分支与提交: {branch} @ {head_sha} ({'工作区干净' if not dirty_files else f'有 {len(dirty_files)} 项未提交改动'})")
    print(f"最新 Tag:   {latest or '(尚无版本标签)'}")
    print(f"代码版本:   {json.dumps(code_versions, ensure_ascii=False)}")
    if lock["held"]:
        meta = lock.get("meta") or {}
        print(f"发布锁:     🔒 占用中（版本={meta.get('version', '?')}，目标={meta.get('target', '?')}，PID={meta.get('pid', '?')}）")
    else:
        print("发布锁:     🔓 空闲")

    if commits:
        print(f"\n待发布提交（自 {latest or '初始提交'} 起共 {len(commits)} 条）:")
        for c in commits[:12]:
            print(f"  - {c['sha']}  {c['subject']}")
        if len(commits) > 12:
            print(f"  ... 其余 {len(commits) - 12} 条")
    else:
        print(f"\n待发布提交: 无（HEAD 与 {latest} 一致）")

    if records:
        print("\n最近发布记录:")
        for r in records:
            ver = r.get("version") or r.get("rolled_back_to") or "?"
            print(
                f"  - {ver:<10} target={r.get('target', '?'):<8} status={r.get('status', '?'):<10} "
                f"time={r.get('released_at', '?')}  {r.get('note', '')}"
            )

    if live_backend is not None:
        print(f"\n线上后端探测: {json.dumps(live_backend, ensure_ascii=False)}")

    return 0


def cmd_ship(args: argparse.Namespace) -> int:
    branch = git("rev-parse", "--abbrev-ref", "HEAD")
    if branch != "main" and not args.allow_branch:
        raise ReleaseError(f"当前位于分支 '{branch}'，标准发布必须在 main 分支执行（或显式传 --allow-branch）")

    dirty_lines = [l for l in git("status", "--porcelain", check=False).splitlines() if l.strip()]
    if dirty_lines and not args.allow_dirty:
        raise ReleaseError(
            "工作区存在未提交改动，请先提交业务代码后再发版（若紧急排障需放行，请加 --allow-dirty）：\n"
            + "\n".join(f"  {l}" for l in dirty_lines[:10])
        )

    if has_origin() and not args.no_push:
        print("==> 同步远端分支与标签信息 ...")
        run_cmd(["git", "fetch", "origin", branch, "--tags", "--quiet"], check=False)
        behind = git("rev-list", "--count", f"HEAD..origin/{branch}", check=False)
        if behind.isdigit() and int(behind) > 0:
            raise ReleaseError(f"本地分支落后 origin/{branch} 共 {behind} 个提交，请先执行 git pull --rebase")

    tag, prev_tag = compute_next_version(args.bump, args.version)
    version_num = tag.lstrip("v")
    commits = collect_commits_since(prev_tag)
    note = (args.note or "").strip()
    if not commits and not note and not args.allow_empty:
        raise ReleaseError(f"自 {prev_tag} 以来暂无新业务提交；如确需发版，请提供 --note 或加 --allow-empty")

    notes_body = build_release_notes(tag, args.target, note, commits)
    date_str = now().strftime("%Y-%m-%d")

    if args.dry_run:
        print("========== DRY-RUN 发版预演（不修改任何文件或线上环境）==========")
        print(f"分支:       {branch} @ {git('rev-parse', '--short', 'HEAD')}")
        print(f"上一版本:   {prev_tag or '(无)'}")
        print(f"目标版本:   {tag} (版本号 {version_num})")
        print(f"部署目标:   {args.target}")
        print(f"推送远端:   {'否 (--no-push)' if args.no_push else f'origin/{branch} + {tag}'}")
        print(f"将同步文件: backend/pyproject.toml, backend/app/main.py, frontend/package.json, CHANGELOG.md, deployments/releases/{tag}.json")
        print("\n--- 变更说明预览 ---")
        print(notes_body)
        print("===============================================================")
        return 0

    lock = ReleaseLock(git_common_dir() / LOCK_NAME, args.wait)
    lock.acquire(
        {
            "action": "ship",
            "version": tag,
            "target": args.target,
            "pid": os.getpid(),
            "started_at": now().isoformat(timespec="seconds"),
        }
    )

    base_commit = git("rev-parse", "HEAD")
    committed_release = False
    created_tag = False

    try:
        # 1. 发版前门禁校验
        checks = run_pre_release_checks(args.target, skip_tests=args.skip_tests)

        # 2. 更新版本号文件、CHANGELOG 与发布台账记录
        print(f"==> 升级版本号至 {tag} 并更新变更日志与发布台账 ...")
        touched_files = sync_version_files(version_num)
        touched_files.append(update_changelog(tag, date_str, notes_body))

        RECORDS_DIR.mkdir(parents=True, exist_ok=True)
        record_path = RECORDS_DIR / f"{tag}.json"
        record = {
            "version": tag,
            "target": args.target,
            "status": "released",
            "released_at": now().isoformat(timespec="seconds"),
            "previous_tag": prev_tag,
            "base_commit": base_commit,
            "dirty": bool(dirty_lines),
            "note": note,
            "checks": checks,
            "commits": commits,
        }
        record_path.write_text(json.dumps(record, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        touched_files.append(record_path)

        # 3. 精准只暂存版本元数据文件（不碰工作区其他潜在未提交改动）
        rel_paths = [str(p.relative_to(REPO)) for p in touched_files]
        run_cmd(["git", "add", "--", *rel_paths])
        commit_msg = f"chore(release): {tag}" + (f" - {note}" if note else "")
        run_cmd(["git", "commit", "-m", commit_msg, "--", *rel_paths])
        committed_release = True

        # 4. 打附注标签
        tag_msg = f"Release {tag}\n\n{notes_body}"
        run_cmd(["git", "tag", "-a", tag, "-m", tag_msg])
        created_tag = True

        # 5. 先执行线上部署并健康核验（失败时自动回退本地提交与 tag，不污染远端）
        verified: dict[str, str] = {}
        if args.target != "none":
            verified = deploy_target(
                args.target,
                work_dir=REPO,
                expected_version=version_num,
                skip_verify=args.skip_verify,
            )

        # 6. 部署成功后再推送代码、tag 并创建 GitHub Release
        published = push_and_create_github_release(
            branch,
            tag,
            notes_body,
            no_push=args.no_push,
            no_gh_release=args.no_github_release,
        )

        print(f"\n✅ 发布完成：{tag}")
        print(f"   - 部署目标：{args.target}")
        if verified:
            print(f"   - 线上核验：{json.dumps(verified, ensure_ascii=False)}")
        print(f"   - 远端发布：{json.dumps(published, ensure_ascii=False)}")
        return 0

    except Exception:
        # 仅在尚未推至远端前的本地失败自动清理，防止残留坏 tag
        if created_tag:
            run_cmd(["git", "tag", "-d", tag], check=False)
        if committed_release:
            if dirty_lines:
                print("⚠️  发布失败：已删除本地 tag，因启用了 --allow-dirty 请手动确认 git reset --soft HEAD~1", file=sys.stderr)
            else:
                run_cmd(["git", "reset", "--hard", base_commit], check=False)
                print(f"↩️  发布失败：已自动回退本地未推送的版本提交与标签 {tag}，仓库恢复至 {base_commit[:7]}", file=sys.stderr)
        raise
    finally:
        lock.release()


def cmd_rollback(args: argparse.Namespace) -> int:
    target_tag = args.to if args.to.startswith("v") else f"v{args.to}"
    if not git("rev-parse", "--verify", f"refs/tags/{target_tag}", check=False):
        raise ReleaseError(f"未找到历史标签 {target_tag}，请先执行 git fetch --tags 确认")

    target_sha = git("rev-parse", f"refs/tags/{target_tag}^{{commit}}")
    version_num = target_tag.lstrip("v") if parse_semver(target_tag) else None

    if args.dry_run:
        print("========== DRY-RUN 回滚预演 ==========")
        print(f"回滚目标版本: {target_tag} ({target_sha[:8]})")
        print(f"回滚部署范围: {args.target}")
        print("实现方式:     在临时 git worktree 检出目标 tag 并执行对应部署脚本，不改动当前工作区")
        print("======================================")
        return 0

    lock = ReleaseLock(git_common_dir() / LOCK_NAME, args.wait)
    lock.acquire(
        {
            "action": "rollback",
            "version": target_tag,
            "target": args.target,
            "pid": os.getpid(),
            "started_at": now().isoformat(timespec="seconds"),
        }
    )

    tmp_dir = Path(tempfile.mkdtemp(prefix=f"heto_rollback_{target_tag}_"))
    worktree_added = False
    try:
        print(f"==> 在临时 worktree 检出 {target_tag} ({target_sha[:8]}) ...")
        run_cmd(["git", "worktree", "add", "--detach", str(tmp_dir), target_tag])
        worktree_added = True

        # 复用本机部署参数与前端 node_modules（若存在），加快应急回滚速度
        local_deploy_env = REPO / ".env.deploy.local"
        if local_deploy_env.exists():
            os.symlink(local_deploy_env, tmp_dir / ".env.deploy.local")
        local_nm = REPO / "frontend" / "node_modules"
        if args.target in ("frontend", "all") and local_nm.exists() and not (tmp_dir / "frontend" / "node_modules").exists():
            os.symlink(local_nm, tmp_dir / "frontend" / "node_modules")

        verified = deploy_target(
            args.target,
            work_dir=tmp_dir,
            expected_version=version_num,
            skip_verify=args.skip_verify,
        )

        # 落盘一条回滚审计记录
        RECORDS_DIR.mkdir(parents=True, exist_ok=True)
        ts_slug = now().strftime("%Y%m%d-%H%M%S")
        rec_path = RECORDS_DIR / f"rollback-{ts_slug}-to-{target_tag}.json"
        rec = {
            "action": "rollback",
            "rolled_back_to": target_tag,
            "target_commit": target_sha,
            "target": args.target,
            "status": "rolled_back",
            "released_at": now().isoformat(timespec="seconds"),
            "note": (args.note or f"紧急回滚至 {target_tag}").strip(),
            "verified": verified,
        }
        rec_path.write_text(json.dumps(rec, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

        print(f"\n✅ 回滚完成：线上 {args.target} 已恢复至 {target_tag} ({target_sha[:8]})")
        print(f"   - 回滚记录：{rec_path.relative_to(REPO)}（建议按需提交归档）")
        if verified:
            print(f"   - 线上核验：{json.dumps(verified, ensure_ascii=False)}")
        return 0
    finally:
        if worktree_added:
            run_cmd(["git", "worktree", "remove", "--force", str(tmp_dir)], check=False)
        shutil.rmtree(tmp_dir, ignore_errors=True)
        lock.release()


# ------------------------------------------------------------------ CLI 入口

def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="release.py",
        description="Heto (印契云) 统一版本管理、上线发布与应急回滚工具",
    )
    sub = p.add_subparsers(dest="cmd", required=True)

    p_status = sub.add_parser("status", help="查看当前版本、未发布提交、发布锁与最近发布记录")
    p_status.add_argument("--json", action="store_true", help="以 JSON 格式输出（供脚本或 Agent 读取）")
    p_status.add_argument("--online", action="store_true", help="同时探测线上后端健康与运行版本号")
    p_status.set_defaults(func=cmd_status)

    p_ship = sub.add_parser("ship", help="执行标准发版上线：校验 -> 升版/CHANGELOG -> 打 tag -> 部署 -> 推代码/Release")
    vgroup = p_ship.add_mutually_exclusive_group(required=True)
    vgroup.add_argument("--bump", choices=("patch", "minor", "major"), help="按 SemVer 自动递增版本")
    vgroup.add_argument("--version", help="显式指定目标版本（如 v1.2.0）")
    p_ship.add_argument(
        "--target",
        choices=("frontend", "backend", "all", "none"),
        default="all",
        help="上线部署目标：frontend / backend / all（默认，先后端后前端）/ none（仅推 GitHub 版本）",
    )
    p_ship.add_argument("--note", default="", help="本次版本核心说明（写入 CHANGELOG、tag 与 GitHub Release）")
    p_ship.add_argument("--dry-run", action="store_true", help="仅预演发版计划，不修改文件、不部署、不推送")
    p_ship.add_argument("--wait", type=int, default=60, help="发布锁被占用时的最长等待秒数（默认 60）")
    p_ship.add_argument("--skip-tests", action="store_true", help="跳过后端 pytest E2E 测试（会记录在发布台账中）")
    p_ship.add_argument("--skip-verify", action="store_true", help="跳过部署后的线上健康/入口自动校验")
    p_ship.add_argument("--no-push", action="store_true", help="仅完成本地打版与部署，不自动 git push")
    p_ship.add_argument("--no-github-release", action="store_true", help="推送代码与 tag，但不自动创建 GitHub Release")
    p_ship.add_argument("--allow-dirty", action="store_true", help="紧急豁免工作区未提交改动（不推荐，会标记 dirty）")
    p_ship.add_argument("--allow-branch", action="store_true", help="允许在非 main 分支执行发版")
    p_ship.add_argument("--allow-empty", action="store_true", help="无新业务提交时也允许发版")
    p_ship.set_defaults(func=cmd_ship)

    p_rb = sub.add_parser("rollback", help="将线上环境安全回滚到任意历史版本 tag")
    p_rb.add_argument("--to", required=True, help="目标历史版本号（例如 v1.0.0）")
    p_rb.add_argument("--target", choices=("frontend", "backend", "all"), default="all", help="回滚目标（默认 all）")
    p_rb.add_argument("--note", default="", help="回滚原因说明")
    p_rb.add_argument("--dry-run", action="store_true", help="仅预演回滚计划")
    p_rb.add_argument("--wait", type=int, default=60, help="等锁秒数（默认 60）")
    p_rb.add_argument("--skip-verify", action="store_true", help="跳过回滚后的线上自动校验")
    p_rb.set_defaults(func=cmd_rollback)

    return p


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    try:
        return args.func(args)
    except LockBusy as exc:
        print(f"❌ 发布锁被占用：{json.dumps(exc.holder, ensure_ascii=False)}", file=sys.stderr)
        return 3
    except ReleaseError as exc:
        print(f"❌ {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
