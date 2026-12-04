'use strict';

// AES-256-GCM 加密的本地数据存储。
// 启动时自动在 userData 目录创建 secret.key 与 data.db。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const VERSION = 1;

function encrypt(obj, key) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plain = Buffer.from(JSON.stringify(obj), 'utf8');
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([Buffer.from([VERSION]), iv, tag, body]);
}

function decrypt(buf, key) {
  if (!Buffer.isBuffer(buf) || buf.length < 30 || buf[0] !== VERSION) throw new Error('无效的数据文件');
  const iv = buf.slice(1, 13);
  const tag = buf.slice(13, 29);
  const body = buf.slice(29);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return JSON.parse(Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8'));
}

function createStore(userDataDir) {
  fs.mkdirSync(userDataDir, { recursive: true });

  const keyPath = path.join(userDataDir, 'secret.key');
  const dbPath = path.join(userDataDir, 'data.db');

  let key;
  if (fs.existsSync(keyPath)) {
    key = fs.readFileSync(keyPath);
    if (key.length !== 32) {
      key = crypto.randomBytes(32);
      fs.writeFileSync(keyPath, key, { mode: 0o600 });
    }
  } else {
    key = crypto.randomBytes(32);
    fs.writeFileSync(keyPath, key, { mode: 0o600 });
  }

  let data = {};
  if (fs.existsSync(dbPath)) {
    try {
      data = decrypt(fs.readFileSync(dbPath), key);
      if (!data || typeof data !== 'object' || Array.isArray(data)) data = {};
    } catch (e) {
      data = {};
    }
  }

  function save() {
    const tmp = dbPath + '.tmp';
    fs.writeFileSync(tmp, encrypt(data, key), { mode: 0o600 });
    fs.renameSync(tmp, dbPath);
  }

  // 启动时立即创建/刷新数据库文件
  save();

  return {
    dbPath,
    get(k, fallback) {
      return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : fallback;
    },
    set(k, v) {
      data[k] = v;
      save();
      return true;
    },
    del(k) {
      delete data[k];
      save();
      return true;
    },
    all() {
      return Object.assign({}, data);
    },
  };
}

module.exports = { createStore };
