// ============================================================
// 更新相关的 URL 单一真源
// 只有这里写仓库地址；latest.json / meta.js / 各端源码都从它派生。
// 换仓库 = 改这一个文件，然后跑 `node scripts/build-version.mjs`。
// ============================================================

/** GitHub 主仓库（owner/repo） */
export const GITHUB = { owner: 'zk26', repo: 'Douyin_FireHelper', branch: 'main' };

/** Gitee 镜像仓库（国内直连；raw 会 302 到 raw.giteeusercontent.com 的临时签名链接） */
export const GITEE = { owner: 'ikee002', repo: 'Douyin_FireHelper', branch: 'main' };

/** 完整 .user.js 在仓库中的路径（构建时会在根目录生成同名副本） */
export const USERJS_SOURCE_PATH = '猴管/DouyinFireHelper.user.js';
export const USERJS_PUBLIC_PATH = 'DouyinFireHelper.user.js';
export const META_PATH = 'update/DouyinFireHelper.meta.js';
export const LATEST_PATH = 'update/latest.json';
export const VERSION_PATH = 'VERSION';

/**
 * 更新源节点：三个是 jsDelivr 的 GitHub 镜像节点，实测国内直连可达。
 * cdn.jsdelivr.net 与 fastly.jsdelivr.net 会 301 到 raw.githubusercontent.com（被墙），
 * 所以不作为源；GitHub 仓库本身不需要额外配置。
 */
export const FEED_NODES = [
  { name: 'jsdelivr-gcore', host: 'gcore.jsdelivr.net' },
  { name: 'jsdelivr-testingcf', host: 'testingcf.jsdelivr.net' },
  { name: 'jsdmirror', host: 'cdn.jsdmirror.com' },
];

export const nodeRaw = (host, file) =>
  `https://${host}/gh/${GITHUB.owner}/${GITHUB.repo}@${GITHUB.branch}/${file}`;

export const giteeRaw = (file) =>
  `https://gitee.com/${GITEE.owner}/${GITEE.repo}/raw/${GITEE.branch}/${file}`;

/** 油猴 @updateURL / @downloadURL 与 latest.json 里的安装地址都用首选 jsDelivr 节点 */
export const cdnRaw = (file) => nodeRaw(FEED_NODES[0].host, file);

export const githubReleasePage = () =>
  `https://github.com/${GITHUB.owner}/${GITHUB.repo}/releases`;

/**
 * 更新源数组（顺序即优先级展示顺序，请求永远并行）。
 * gitee 为保底源（国内直连）：超时更宽松，其余源全失败时仍能兜底。
 * 与 core/update-check.js 的 FEEDS 必须保持一致。
 */
export const BACKUP_TIMEOUT_MS = 8000;

export const FEEDS = [
  { name: 'gitee', url: giteeRaw(LATEST_PATH), timeoutMs: BACKUP_TIMEOUT_MS, backup: true },
  ...FEED_NODES.map((n) => ({ name: n.name, url: nodeRaw(n.host, LATEST_PATH) })),
];

/** 单源超时（毫秒），冻结值 */
export const TIMEOUT_MS = 2500;

/** 各源 host（用于 verify 断言 5 的交叉校验） */
export const FEED_HOSTS = ['gitee.com', ...FEED_NODES.map((n) => n.host)];

/** 源自身不直接请求、但重定向后会用到的 host */
export const EXTRA_CONNECT_HOSTS = ['raw.giteeusercontent.com'];

/** @connect 必须覆盖的全部 host */
export const CONNECT_HOSTS = [...FEED_HOSTS, ...EXTRA_CONNECT_HOSTS, 'localhost'];
