#!/usr/bin/env node
// ============================================================
// 把 GitHub Release 的资产镜像到 Gitee（客户端「保底下载源」依赖它）
//
//   TARGET_TAG=v5.4.1 GITEE_TOKEN=xxx node .github/scripts/sync-release-gitee.mjs
//   TARGET_TAG=all     # 全量补齐历史版本（很慢，仅手动）
//   （不传 TARGET_TAG = 只同步最新一个正式 Release）
//
// 设计要点：
//   - 按 tag 精确同步，避免像旧 action 那样每次都遍历全部历史版本（百 MB 串行上传，动辄几十分钟）
//   - 每个请求都有硬超时，Gitee 偶发挂起不会把整个 job 卡死
//   - 资产同名已存在则跳过 —— 可重复执行做增量补齐
//   - draft 记录直接跳过（旧 action 因为缺 tag_name 的 draft 崩过）
// ============================================================

// 上传改用 curl：Node 全局 fetch（undici）有 300 秒内置 bodyTimeout，
// Gitee 上传大文件时连接建立后数据不流动，fetch 必在 305s 左右抛 "fetch failed"，
// 脚本自己的 AbortController 超时（20 分钟）根本轮不到生效。curl 无此限制，
// 且失败时能拿到 Gitee 的真实 HTTP 状态与响应体，便于定位 WAF 拦截。
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const GH = { owner: 'zk26', repo: 'Douyin_FireHelper' };
const GE = { owner: 'ikee002', repo: 'Douyin_FireHelper' };
const TOKEN = process.env.GITEE_TOKEN || '';
const TARGET_TAG = (process.env.TARGET_TAG || '').trim();
const API_TIMEOUT = 60_000;
const ASSET_TIMEOUT = 15 * 60_000;
// Gitee 仓库附件总配额 1 GB（含发行版附件）。历史版本资产全量保留必然撑爆，
// 上传会整包传完再被 400 拒绝。保底源只需最近几个版本可下载，多余的自动清理。
const KEEP_RELEASES = Math.max(1, parseInt(process.env.GITEE_KEEP_RELEASES || '3', 10));

const started = Date.now();
const log = (...a) => console.log(`[${((Date.now() - started) / 1000).toFixed(1)}s]`, ...a);

if (!TOKEN) {
  console.error('缺少 GITEE_TOKEN');
  process.exit(1);
}

const giteeApi = (p) =>
  `https://gitee.com/api/v5${p}${p.includes('?') ? '&' : '?'}access_token=${encodeURIComponent(TOKEN)}`;

async function req(url, opts = {}, timeoutMs = API_TIMEOUT) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    return await fetch(url, { ...opts, signal: ac.signal });
  } finally {
    clearTimeout(timer);
  }
}

const ghHeaders = { 'User-Agent': 'dfh-release-sync', Accept: 'application/vnd.github+json' };
if (process.env.GITHUB_TOKEN) ghHeaders.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

async function listGhReleases() {
  const out = [];
  for (let page = 1; page <= 10; page++) {
    const res = await req(`https://api.github.com/repos/${GH.owner}/${GH.repo}/releases?per_page=100&page=${page}`, { headers: ghHeaders });
    if (!res.ok) throw new Error(`列 GitHub Release 失败 HTTP ${res.status}`);
    const arr = await res.json();
    if (!Array.isArray(arr) || !arr.length) break;
    out.push(...arr);
    if (arr.length < 100) break;
  }
  // draft 没有 tag_name，必须过滤，否则后面读 rel.tag_name 会崩
  return out.filter((r) => !r.draft && r.tag_name && !r.tag_name.startsWith('untagged'));
}

async function getGiteeRelease(tag) {
  const res = await req(giteeApi(`/repos/${GE.owner}/${GE.repo}/releases/tags/${encodeURIComponent(tag)}`));
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`查询 Gitee Release 失败 HTTP ${res.status}`);
  const data = await res.json();
  // Gitee 对不存在的 tag 会返回 200 + null
  return data && data.id ? data : null;
}

async function createGiteeRelease(rel) {
  const body = {
    tag_name: rel.tag_name,
    name: rel.name || rel.tag_name,
    body: rel.body || '',
    prerelease: !!rel.prerelease,
    target_commitish: 'main',
  };
  const res = await req(giteeApi(`/repos/${GE.owner}/${GE.repo}/releases`), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`创建 Gitee Release 失败 HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

const UPLOAD_HEADERS = {
  // Gitee 的 WAF 会拦掉非浏览器 UA 的大体积 multipart POST，这里伪装成浏览器
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
  Referer: 'https://gitee.com/ikee002/Douyin_FireHelper/releases',
  Accept: 'application/json, text/plain, */*',
};

const UPLOAD_MAX_TIME = 9000; // curl --max-time（秒）：实测管道 ~11KB/s，81MB exe 需约 2 小时
const UPLOAD_PROC_TIMEOUT = 9300_000; // 子进程硬超时，略大于 curl 自身

async function uploadAsset(relId, name, buf) {
  const tmp = path.join(os.tmpdir(), `dfh-upload-${Date.now()}-${name}`);
  const respFile = `${tmp}.resp`;
  fs.writeFileSync(tmp, buf);
  try {
    for (let attempt = 1; attempt <= 3; attempt++) {
      const url = giteeApi(`/repos/${GE.owner}/${GE.repo}/releases/${relId}/attach_files`);
      try {
        const codeStr = execFileSync('curl', [
          '-sS',
          '--connect-timeout', '30',
          '--max-time', String(UPLOAD_MAX_TIME),
          '-o', respFile,
          '-w', '%{http_code}',
          '-X', 'POST',
          '-H', `User-Agent: ${UPLOAD_HEADERS['User-Agent']}`,
          '-H', `Referer: ${UPLOAD_HEADERS.Referer}`,
          '-H', 'Accept: application/json, text/plain, */*',
          '-F', `file=@${tmp};filename=${name}`,
          url,
        ], { timeout: UPLOAD_PROC_TIMEOUT, encoding: 'utf8' });
        const code = parseInt(String(codeStr).trim(), 10);
        if (code >= 200 && code < 300) return;
        const body = fs.readFileSync(respFile, 'utf8').slice(0, 500);
        if (attempt === 3) throw new Error(`上传失败 HTTP ${code} ${body}`);
        log(`  上传 ${name} 第 ${attempt} 次失败 HTTP ${code}，响应：${body.slice(0, 200)}`);
      } catch (e) {
        // curl 非零退出（超时/连接中断）也会走到这里，把已有响应体一并带出来
        let body = '';
        try { body = fs.readFileSync(respFile, 'utf8').slice(0, 500); } catch (_) { /* 无响应体 */ }
        const msg = body ? `${e.message.split('\n')[0]} ${body}` : e.message.split('\n')[0];
        if (attempt === 3) throw new Error(`上传失败：${msg}`);
        log(`  上传 ${name} 第 ${attempt} 次异常：${msg}，重试…`);
      }
      await new Promise((r) => setTimeout(r, 5000 * attempt));
    }
  } finally {
    fs.rmSync(tmp, { force: true });
    fs.rmSync(respFile, { force: true });
  }
}

async function listGiteeReleases() {
  const out = [];
  for (let page = 1; page <= 20; page++) {
    const res = await req(giteeApi(`/repos/${GE.owner}/${GE.repo}/releases?per_page=100&page=${page}`));
    if (!res.ok) throw new Error(`列 Gitee Release 失败 HTTP ${res.status}`);
    const arr = await res.json();
    if (!Array.isArray(arr) || !arr.length) break;
    out.push(...arr);
    if (arr.length < 100) break;
  }
  // 创建时间倒序，保证「最新 K 个」判断不受接口排序影响
  out.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  return out;
}

async function pruneOldReleases(releases, protectTags) {
  // 直接删除保留窗口外的整个 Gitee Release：单个附件的 DELETE attach_files 实测
  // 恒 404（文档在但行为不符），整删 Release 是文档确认且必然释放配额的方式。
  // 只删 Release 不删 tag，历史源码归档不受影响；保底源仅需最新几个版本可下载。
  const protect = new Set(protectTags);
  const keep = new Set(releases.slice(0, KEEP_RELEASES).map((r) => r.tag_name));
  let freed = 0;
  for (const rel of releases) {
    if (protect.has(rel.tag_name) || keep.has(rel.tag_name)) continue;
    try {
      const res = await req(giteeApi(`/repos/${GE.owner}/${GE.repo}/releases/${rel.id}`), { method: 'DELETE' });
      if (res.ok) { freed++; log(`  已删除 ${rel.tag_name}（及其 ${((rel.assets || []).length)} 个附件）`); }
      else log(`  删除 ${rel.tag_name} 失败 HTTP ${res.status}`);
    } catch (e) {
      log(`  删除 ${rel.tag_name} 异常：${e.message}`);
    }
  }
  log(`配额清理完成：共删除 ${freed} 个历史 Release（保留最新 ${KEEP_RELEASES} 个）`);
}

const GH_DL_HEADERS = ['-H', 'User-Agent: dfh-release-sync'];

async function downloadToTmp(url, dest) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      execFileSync('curl', [
        '-sSfL',
        '--connect-timeout', '30',
        '--max-time', String(Math.floor(ASSET_TIMEOUT / 1000)),
        ...GH_DL_HEADERS,
        '-o', dest,
        url,
      ], { timeout: ASSET_TIMEOUT + 60_000 });
      if (fs.existsSync(dest) && fs.statSync(dest).size > 0) return;
      throw new Error('下载结果为空');
    } catch (e) {
      if (attempt === 3) throw e;
      log(`  下载重试（第 ${attempt} 次：${String(e.message).split('\n')[0].slice(0, 120)}）`);
      await new Promise((r) => setTimeout(r, 5000 * attempt));
    }
  }
}

async function syncOne(rel) {
  log(`处理 ${rel.tag_name}（GitHub 资产 ${rel.assets.length} 个）`);
  let gitee = await getGiteeRelease(rel.tag_name);
  if (!gitee) {
    log(`  Gitee 上还没有 ${rel.tag_name}，创建中…`);
    gitee = await createGiteeRelease(rel);
    log(`  已创建 release id=${gitee.id}`);
  }
  const have = new Set((gitee.assets || []).map((a) => a.name));
  const todo = rel.assets.filter((a) => !have.has(a.name));
  if (!todo.length) {
    log(`  资产已全部同步，跳过`);
    return;
  }
  for (const a of todo) {
    log(`  下载 ${a.name}（${(a.size / 1048576).toFixed(1)} MB）…`);
    const tmpDl = path.join(os.tmpdir(), `dfh-dl-${Date.now()}-${a.name}`);
    try {
      await downloadToTmp(a.browser_download_url, tmpDl);
      const buf = fs.readFileSync(tmpDl);
      log(`  下载完成 ${(buf.length / 1048576).toFixed(1)} MB，上传到 Gitee…`);
      await uploadAsset(gitee.id, a.name, buf);
      log(`  ✓ 已上传 ${a.name}`);
    } finally {
      fs.rmSync(tmpDl, { force: true });
    }
  }
}

async function main() {
  const all = await listGhReleases();
  let targets;
  if (TARGET_TAG === 'all') {
    targets = all;
  } else if (TARGET_TAG) {
    targets = all.filter((r) => r.tag_name === TARGET_TAG);
    if (!targets.length) throw new Error(`GitHub 上找不到 tag ${TARGET_TAG}`);
  } else {
    targets = all.slice(0, 1);
  }
  log(`共 ${all.length} 个正式 Release，本次同步 ${targets.length} 个：${targets.map((t) => t.tag_name).join(', ')}`);

  // 上传前先腾配额：Gitee 附件总配额 1 GB，历史资产不清理必然 400
  try {
    const giteeReleases = await listGiteeReleases();
    await pruneOldReleases(giteeReleases, targets.map((t) => t.tag_name));
  } catch (e) {
    log(`配额清理失败（继续尝试上传）：${e.message}`);
  }

  let failed = 0;
  for (const rel of targets) {
    try {
      await syncOne(rel);
    } catch (e) {
      failed++;
      console.log(`::error::${rel.tag_name} 同步失败：${e.message}`);
    }
  }
  log(`结束：成功 ${targets.length - failed}，失败 ${failed}`);
  process.exit(failed && failed === targets.length ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
