const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { DatabaseSync } = require('node:sqlite');
const scrypt = promisify(crypto.scrypt);
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const uuid = () => crypto.randomUUID();
async function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const key = await scrypt(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `${salt}:${key.toString('hex')}`;
}
async function checkPassword(password, stored) {
  const [salt, expected] = stored.split(':');
  const actual = (await hashPassword(password, salt)).split(':')[1];
  return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(actual, 'hex'));
}
function openStore(directory) {
  const exists = fs.existsSync(directory);
  if (exists && (!fs.existsSync(path.join(directory, 'app.sqlite')) || !fs.existsSync(path.join(directory, 'secret.key')))) {
    throw new Error('Incomplete application storage. Restore the complete data directory from a backup; automatic replacement is disabled.');
  }
  fs.mkdirSync(directory, { recursive: true });
  const secretPath = path.join(directory, 'secret.key');
  if (!exists) fs.writeFileSync(secretPath, crypto.randomBytes(32), { mode: 0o600, flag: 'wx' });
  const secret = fs.readFileSync(secretPath);
  if (secret.length !== 32) throw new Error('Invalid signing-key encryption secret. Restore the original secret.key.');
  const db = new DatabaseSync(path.join(directory, 'app.sqlite'));
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,username TEXT UNIQUE NOT NULL,password TEXT NOT NULL,
      role TEXT NOT NULL,name TEXT NOT NULL,email TEXT NOT NULL,phone TEXT NOT NULL,address TEXT UNIQUE NOT NULL,
      private_key TEXT NOT NULL,created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id),csrf TEXT NOT NULL,expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS operations(id TEXT PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id),kind TEXT NOT NULL,
      input TEXT NOT NULL,state TEXT NOT NULL,source_chain TEXT,source_tx TEXT,raw_tx TEXT,error TEXT,
      request_key TEXT NOT NULL,created_at INTEGER NOT NULL,UNIQUE(user_id,request_key));
    CREATE TABLE IF NOT EXISTS events(event_key TEXT PRIMARY KEY,chain TEXT NOT NULL,block_number INTEGER NOT NULL,
      tx_hash TEXT NOT NULL,log_index INTEGER NOT NULL,name TEXT NOT NULL,args TEXT NOT NULL,operation_id TEXT);
    CREATE TABLE IF NOT EXISTS relay_jobs(event_key TEXT PRIMARY KEY REFERENCES events(event_key),destination TEXT NOT NULL,
      state TEXT NOT NULL,tx_hash TEXT,raw_tx TEXT,error TEXT,attempts INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS notifications(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id),
      event_key TEXT NOT NULL,kind TEXT NOT NULL,message TEXT NOT NULL,policy_id TEXT,read INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,UNIQUE(user_id,event_key,kind));
    CREATE TABLE IF NOT EXISTS documents(policy_id TEXT PRIMARY KEY,reference TEXT UNIQUE NOT NULL,user_id INTEGER NOT NULL,
      text TEXT NOT NULL,terms_hash TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS login_attempts(key TEXT PRIMARY KEY,count INTEGER NOT NULL,until_time INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS policy_autopay_configs(policy_id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),enabled INTEGER NOT NULL DEFAULT 0,
      schedule_mode TEXT NOT NULL DEFAULT 'ON_DUE_DATE',days_before_due INTEGER NOT NULL DEFAULT 0,
      custom_interval_seconds INTEGER,max_amount_paise INTEGER NOT NULL,max_instalment_number INTEGER NOT NULL,
      min_balance_reserve_paise INTEGER NOT NULL DEFAULT 0,pause_on_failure INTEGER NOT NULL DEFAULT 1,
      next_run_at TEXT,last_run_at TEXT,last_status TEXT,last_reason TEXT,config_tx_hash TEXT,
      last_payment_tx_hash TEXT,updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS policy_autopay_logs(id INTEGER PRIMARY KEY AUTOINCREMENT,policy_id TEXT NOT NULL,
      user_id INTEGER NOT NULL REFERENCES users(id),instalment_number INTEGER,amount_paise INTEGER,
      status TEXT NOT NULL,reason TEXT NOT NULL,tx_hash TEXT,created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_autopay_configs_due ON policy_autopay_configs(enabled,next_run_at);
    CREATE INDEX IF NOT EXISTS idx_autopay_configs_user ON policy_autopay_configs(user_id);
    CREATE INDEX IF NOT EXISTS idx_autopay_logs_policy ON policy_autopay_logs(policy_id,id);
    CREATE TABLE IF NOT EXISTS ai_chat_messages(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER NOT NULL REFERENCES users(id),
      role TEXT NOT NULL,content TEXT NOT NULL,model_used TEXT,delivery_mode TEXT,created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_ai_chat_messages_user ON ai_chat_messages(user_id,id);
  `);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  // Forward-only, additive migrations: never recreate or discard an existing data directory.
  const ensureColumns = (table, columns) => {
    const existing = new Set(all(`PRAGMA table_info(${table})`).map(column => column.name));
    for (const [name, definition] of Object.entries(columns)) {
      if (!existing.has(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
    }
  };
  ensureColumns('policy_autopay_configs', {
    enabled: 'INTEGER NOT NULL DEFAULT 0', schedule_mode: "TEXT NOT NULL DEFAULT 'ON_DUE_DATE'",
    days_before_due: 'INTEGER NOT NULL DEFAULT 0', custom_interval_seconds: 'INTEGER',
    max_amount_paise: 'INTEGER NOT NULL DEFAULT 0', max_instalment_number: 'INTEGER NOT NULL DEFAULT 0',
    min_balance_reserve_paise: 'INTEGER NOT NULL DEFAULT 0', pause_on_failure: 'INTEGER NOT NULL DEFAULT 1',
    next_run_at: 'TEXT', last_run_at: 'TEXT', last_status: 'TEXT', last_reason: 'TEXT', config_tx_hash: 'TEXT',
    last_payment_tx_hash: 'TEXT', updated_at: "TEXT NOT NULL DEFAULT ''"
  });
  ensureColumns('policy_autopay_logs', {
    instalment_number: 'INTEGER', amount_paise: 'INTEGER', status: "TEXT NOT NULL DEFAULT ''",
    reason: "TEXT NOT NULL DEFAULT ''", tx_hash: 'TEXT', created_at: "TEXT NOT NULL DEFAULT ''"
  });
  ensureColumns('ai_chat_messages', {
    model_used: 'TEXT', delivery_mode: 'TEXT', created_at: "TEXT NOT NULL DEFAULT ''"
  });
  const meta = (key, value) => value === undefined ? get('SELECT value FROM meta WHERE key=?', key)?.value : run('INSERT OR REPLACE INTO meta VALUES(?,?)', key, value);
  function encrypt(text) {
    const iv = crypto.randomBytes(12), cipher = crypto.createCipheriv('aes-256-gcm', secret, iv);
    const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    return [iv, cipher.getAuthTag(), data].map(part => part.toString('base64')).join('.');
  }
  function decrypt(text) {
    const [iv, tag, data] = text.split('.').map(part => Buffer.from(part, 'base64'));
    const cipher = crypto.createDecipheriv('aes-256-gcm', secret, iv); cipher.setAuthTag(tag);
    return Buffer.concat([cipher.update(data), cipher.final()]).toString('utf8');
  }
  const nowIso = value => value || new Date().toISOString();
  const sqlFlag = value => value ? 1 : 0;
  const read = (object, ...keys) => {
    if (!object || typeof object !== 'object') return undefined;
    for (const key of keys) if (object[key] !== undefined) return object[key];
    return undefined;
  };
  const mapAutoPayConfig = row => row && ({
    policyId: row.policy_id, userId: row.user_id, enabled: Boolean(row.enabled), scheduleMode: row.schedule_mode,
    daysBeforeDue: row.days_before_due, customIntervalSeconds: row.custom_interval_seconds,
    maxAmountPaise: row.max_amount_paise, maxInstalmentNumber: row.max_instalment_number,
    minBalanceReservePaise: row.min_balance_reserve_paise, pauseOnFailure: Boolean(row.pause_on_failure),
    nextRunAt: row.next_run_at, lastRunAt: row.last_run_at, lastStatus: row.last_status, lastReason: row.last_reason,
    configTxHash: row.config_tx_hash, lastPaymentTxHash: row.last_payment_tx_hash, updatedAt: row.updated_at
  });
  const mapAutoPayLog = row => row && ({
    id: row.id, policyId: row.policy_id, userId: row.user_id, instalmentNumber: row.instalment_number,
    amountPaise: row.amount_paise, status: row.status, reason: row.reason, txHash: row.tx_hash, createdAt: row.created_at
  });
  const mapChatMessage = row => row && ({
    id: row.id, userId: row.user_id, role: row.role, content: row.content,
    modelUsed: row.model_used, deliveryMode: row.delivery_mode, createdAt: row.created_at
  });
  const getAutoPayConfig = policyId =>
    mapAutoPayConfig(get('SELECT * FROM policy_autopay_configs WHERE policy_id=?', String(policyId)));
  function saveAutoPayConfig(policyId, config = {}) {
    const id = String(policyId), existing = getAutoPayConfig(id);
    const userId = read(config, 'userId', 'user_id') ?? existing?.userId;
    if (userId === undefined || userId === null) throw new Error('Auto-Pay configuration requires a user id.');
    const customIntervalSeconds = read(config, 'customIntervalSeconds', 'custom_interval_seconds');
    const nextRunAt = read(config, 'nextRunAt', 'next_run_at');
    const lastRunAt = read(config, 'lastRunAt', 'last_run_at');
    const lastStatus = read(config, 'lastStatus', 'last_status');
    const lastReason = read(config, 'lastReason', 'last_reason');
    const configTxHash = read(config, 'configTxHash', 'config_tx_hash');
    const lastPaymentTxHash = read(config, 'lastPaymentTxHash', 'last_payment_tx_hash');
    const value = {
      userId,
      enabled: sqlFlag(read(config, 'enabled') ?? existing?.enabled ?? false),
      scheduleMode: read(config, 'scheduleMode', 'schedule_mode') ?? existing?.scheduleMode ?? 'ON_DUE_DATE',
      daysBeforeDue: read(config, 'daysBeforeDue', 'days_before_due') ?? existing?.daysBeforeDue ?? 0,
      customIntervalSeconds: customIntervalSeconds !== undefined ? customIntervalSeconds : existing?.customIntervalSeconds ?? null,
      maxAmountPaise: read(config, 'maxAmountPaise', 'max_amount_paise') ?? existing?.maxAmountPaise ?? 0,
      maxInstalmentNumber: read(config, 'maxInstalmentNumber', 'max_instalment_number') ?? existing?.maxInstalmentNumber ?? 0,
      minBalanceReservePaise: read(config, 'minBalanceReservePaise', 'min_balance_reserve_paise') ?? existing?.minBalanceReservePaise ?? 0,
      pauseOnFailure: sqlFlag(read(config, 'pauseOnFailure', 'pause_on_failure') ?? existing?.pauseOnFailure ?? true),
      nextRunAt: nextRunAt !== undefined ? nextRunAt : existing?.nextRunAt ?? null,
      lastRunAt: lastRunAt !== undefined ? lastRunAt : existing?.lastRunAt ?? null,
      lastStatus: lastStatus !== undefined ? lastStatus : existing?.lastStatus ?? null,
      lastReason: lastReason !== undefined ? lastReason : existing?.lastReason ?? null,
      configTxHash: configTxHash !== undefined ? configTxHash : existing?.configTxHash ?? null,
      lastPaymentTxHash: lastPaymentTxHash !== undefined ? lastPaymentTxHash : existing?.lastPaymentTxHash ?? null,
      updatedAt: nowIso(read(config, 'updatedAt', 'updated_at'))
    };
    run(`INSERT INTO policy_autopay_configs(policy_id,user_id,enabled,schedule_mode,days_before_due,
      custom_interval_seconds,max_amount_paise,max_instalment_number,min_balance_reserve_paise,pause_on_failure,
      next_run_at,last_run_at,last_status,last_reason,config_tx_hash,last_payment_tx_hash,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(policy_id) DO UPDATE SET user_id=excluded.user_id,enabled=excluded.enabled,
      schedule_mode=excluded.schedule_mode,days_before_due=excluded.days_before_due,
      custom_interval_seconds=excluded.custom_interval_seconds,max_amount_paise=excluded.max_amount_paise,
      max_instalment_number=excluded.max_instalment_number,min_balance_reserve_paise=excluded.min_balance_reserve_paise,
      pause_on_failure=excluded.pause_on_failure,next_run_at=excluded.next_run_at,last_run_at=excluded.last_run_at,
      last_status=excluded.last_status,last_reason=excluded.last_reason,config_tx_hash=excluded.config_tx_hash,
      last_payment_tx_hash=excluded.last_payment_tx_hash,updated_at=excluded.updated_at`,
      id, value.userId, value.enabled, value.scheduleMode, value.daysBeforeDue, value.customIntervalSeconds,
      value.maxAmountPaise, value.maxInstalmentNumber, value.minBalanceReservePaise, value.pauseOnFailure,
      value.nextRunAt, value.lastRunAt, value.lastStatus, value.lastReason, value.configTxHash,
      value.lastPaymentTxHash, value.updatedAt);
    return getAutoPayConfig(id);
  }
  const listDueAutoPayConfigs = (now = new Date().toISOString(), limit = 100) =>
    all(`SELECT * FROM policy_autopay_configs WHERE enabled=1 AND next_run_at IS NOT NULL
      AND next_run_at<=? ORDER BY next_run_at,policy_id LIMIT ?`, now, Math.max(1, Number(limit) || 100))
      .map(mapAutoPayConfig);
  const listAutoPayConfigsForUser = userId =>
    all('SELECT * FROM policy_autopay_configs WHERE user_id=? ORDER BY updated_at DESC', userId).map(mapAutoPayConfig);
  const removeAutoPayConfig = policyId =>
    Number(run('DELETE FROM policy_autopay_configs WHERE policy_id=?', String(policyId)).changes);
  function addAutoPayLog(log = {}) {
    const policyId = read(log, 'policyId', 'policy_id'), userId = read(log, 'userId', 'user_id');
    const status = read(log, 'status'), reason = read(log, 'reason') ?? '';
    if (policyId === undefined || policyId === null || userId === undefined || userId === null || !status)
      throw new Error('Auto-Pay log requires policyId, userId and status.');
    const result = run(`INSERT INTO policy_autopay_logs(policy_id,user_id,instalment_number,amount_paise,status,reason,tx_hash,created_at)
      VALUES(?,?,?,?,?,?,?,?)`, String(policyId), userId,
      read(log, 'instalmentNumber', 'instalment_number') ?? null, read(log, 'amountPaise', 'amount_paise') ?? null,
      status, reason, read(log, 'txHash', 'tx_hash') ?? null, nowIso(read(log, 'createdAt', 'created_at')));
    return mapAutoPayLog(get('SELECT * FROM policy_autopay_logs WHERE id=?', Number(result.lastInsertRowid)));
  }
  const listAutoPayLogs = (policyId, limit = 5) =>
    all('SELECT * FROM policy_autopay_logs WHERE policy_id=? ORDER BY id DESC LIMIT ?', String(policyId),
      Math.max(1, Number(limit) || 5)).map(mapAutoPayLog);
  const listAutoPayLogsForUser = (userId, limit = 50) =>
    all('SELECT * FROM policy_autopay_logs WHERE user_id=? ORDER BY id DESC LIMIT ?', userId,
      Math.max(1, Number(limit) || 50)).map(mapAutoPayLog);
  function addChatMessage(message, role, content, modelUsed, deliveryMode) {
    if (!message || typeof message !== 'object') message = { userId: message, role, content, modelUsed, deliveryMode };
    const userId = read(message, 'userId', 'user_id'), messageRole = read(message, 'role');
    const text = read(message, 'content');
    if (userId === undefined || userId === null || !['user', 'assistant'].includes(messageRole) || typeof text !== 'string')
      throw new Error('Chat message requires userId, role (user/assistant) and text content.');
    const result = run(`INSERT INTO ai_chat_messages(user_id,role,content,model_used,delivery_mode,created_at)
      VALUES(?,?,?,?,?,?)`, userId, messageRole, text, read(message, 'modelUsed', 'model_used') ?? null,
      read(message, 'deliveryMode', 'delivery_mode') ?? null, nowIso(read(message, 'createdAt', 'created_at')));
    return mapChatMessage(get('SELECT * FROM ai_chat_messages WHERE id=?', Number(result.lastInsertRowid)));
  }
  function listChatMessages(userId, limit = 10) {
    const count = Math.max(1, Math.min(Number(limit) || 10, 100));
    return all(`SELECT * FROM (SELECT * FROM ai_chat_messages WHERE user_id=? ORDER BY id DESC LIMIT ?)
      ORDER BY id ASC`, userId, count).map(mapChatMessage);
  }
  const clearChatMessages = userId => Number(run('DELETE FROM ai_chat_messages WHERE user_id=?', userId).changes);
  const autoPay = { getConfig: getAutoPayConfig, saveConfig: saveAutoPayConfig, listDue: listDueAutoPayConfigs,
    listForUser: listAutoPayConfigsForUser, remove: removeAutoPayConfig, addLog: addAutoPayLog,
    listLogs: listAutoPayLogs, listLogsForUser: listAutoPayLogsForUser };
  const chat = { addMessage: addChatMessage, listMessages: listChatMessages, clear: clearChatMessages };
  return { db, run, get, all, meta, encrypt, decrypt, directory, fresh: !exists, close: () => db.close(),
    autoPay, autopay: autoPay, chat, aiChat: chat,
    getAutoPayConfig, saveAutoPayConfig, listDueAutoPayConfigs, listAutoPayConfigsForUser, removeAutoPayConfig,
    addAutoPayLog, listAutoPayLogs, listAutoPayLogsForUser, addChatMessage, listChatMessages, clearChatMessages };
}
module.exports = { openStore, hashPassword, checkPassword, digest, uuid };
