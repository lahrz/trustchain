import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function startTestServer(envOverrides = {}, existingDataDir = null) {
  const tmpDir = existingDataDir || fs.mkdtempSync(path.join(os.tmpdir(), 'tc-api-test-'));
  const port = 3200 + Math.floor(Math.random() * 600);
  const env = {
    ...process.env,
    PORT: String(port),
    TRUSTCHAIN_DATA_DIR: tmpDir,
    DISABLE_HMR: 'true',
    NODE_ENV: 'production',
    ...envOverrides,
  };

  const tsxBin = path.resolve(process.cwd(), 'node_modules', '.bin', 'tsx');
  const proc = spawn(tsxBin, ['server.ts'], {
    cwd: process.cwd(),
    env,
    detached: true,
    stdio: 'ignore',
  });

  const killGroup = () => {
    try {
      if (proc.pid) process.kill(-proc.pid, 'SIGKILL');
    } catch {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
    }
  };

  const baseUrl = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) {
        ready = true;
        break;
      }
    } catch {
      // wait
    }
    await sleep(250);
  }
  if (!ready) {
    killGroup();
    if (!existingDataDir) fs.rmSync(tmpDir, { recursive: true, force: true });
    throw new Error('Test server failed to start');
  }

  return {
    baseUrl,
    dataDir: tmpDir,
    stopOnly: () => killGroup(),
    cleanup: () => {
      killGroup();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

test('Direct API Access Without Admin Password & Complete Backup Flow', async () => {
  const srv = await startTestServer();

  try {
    const healthRes = await fetch(`${srv.baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.data.auth_required, false);

    assert.equal(
      fs.existsSync(path.join(srv.dataDir, 'auth_credentials.json')),
      false,
      'Server must not create auth_credentials.json'
    );

    const metaRes = await fetch(`${srv.baseUrl}/api/meta`);
    assert.equal(metaRes.status, 200);

    const demoRes = await fetch(`${srv.baseUrl}/api/demo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ case_id: 'DEMO-001' }),
    });
    assert.equal(demoRes.status, 200);

    const recOut = await fetch(`${srv.baseUrl}/api/cases/DEMO-001/outcome`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actual_good: false, notes: 'direct access outcome' }),
    });
    assert.equal(recOut.status, 200);

    const expRes = await fetch(`${srv.baseUrl}/api/state/export`);
    assert.equal(expRes.status, 200);
    const expData = (await expRes.json()).data;
    assert.equal(expData.complete_backup.backup_format, 'trustchain.backup.v1');
    assert.equal(expData.complete_backup.audit_log_verified, true);

    // Reject tampered backup
    const badBackup = structuredClone(expData.complete_backup);
    badBackup.audit_log[0].payload.tampered = true;
    const badImport = await fetch(`${srv.baseUrl}/api/state/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: badBackup }),
    });
    assert.equal(badImport.status, 400);

    // Reset + full complete backup restore work directly without passwords
    const resetRes = await fetch(`${srv.baseUrl}/api/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ keep_config: false }),
    });
    assert.equal(resetRes.status, 200);

    const goodImport = await fetch(`${srv.baseUrl}/api/state/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: expData.complete_backup }),
    });
    assert.equal(goodImport.status, 200);
    const importMeta = (await goodImport.json()).data;
    assert.equal(importMeta.restore_report.mode, 'COMPLETE_BACKUP');
    assert.equal(importMeta.restore_report.audit_log_restored, true);
    assert.equal(importMeta.engine_version, 2);

    const selfTestRes = await fetch(`${srv.baseUrl}/api/selftest`, { method: 'POST' });
    assert.equal(selfTestRes.status, 200);
    const selfTestJson = await selfTestRes.json();
    assert.equal(selfTestJson.data.ok, true);
    assert.equal(selfTestJson.data.tests_run, 16);
  } finally {
    srv.cleanup();
  }
});

test('Input Validation, Structured JSON Errors, and Cross-Restart Persistence', async () => {
  const sharedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-restart-test-'));

  const srv1 = await startTestServer({}, sharedDir);
  try {
    // Malformed JSON returns structured 400 JSON
    const badJson = await fetch(`${srv1.baseUrl}/api/decide`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid-json',
    });
    assert.equal(badJson.status, 400);
    const badJsonBody = await badJson.json();
    assert.equal(badJsonBody.ok, false);

    // Unknown /api/* returns JSON 404 even in production mode
    const unknownApi = await fetch(`${srv1.baseUrl}/api/does-not-exist`);
    assert.equal(unknownApi.status, 404);
    const unknownJson = await unknownApi.json();
    assert.equal(unknownJson.ok, false);

    // Invalid /api/decide payload validation
    const invalidDecide = await fetch(`${srv1.baseUrl}/api/decide`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ case_id: '', observations: 'not-an-array' }),
    });
    assert.equal(invalidDecide.status, 400);

    // Run DEMO-001, reject non-boolean actual_good, then record DEFAULT outcome
    const demoRes = await fetch(`${srv1.baseUrl}/api/demo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ case_id: 'DEMO-001' }),
    });
    assert.equal(demoRes.status, 200);

    const badOutcome = await fetch(`${srv1.baseUrl}/api/cases/DEMO-001/outcome`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actual_good: 'false' }),
    });
    assert.equal(badOutcome.status, 400);

    const goodOutcome = await fetch(`${srv1.baseUrl}/api/cases/DEMO-001/outcome`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actual_good: false, notes: 'defaulted pre-restart' }),
    });
    assert.equal(goodOutcome.status, 200);
  } finally {
    srv1.stopOnly();
  }

  // Start fresh server instance pointing to the exact same TRUSTCHAIN_DATA_DIR
  const srv2 = await startTestServer({}, sharedDir);
  try {
    const meta2 = await (await fetch(`${srv2.baseUrl}/api/meta`)).json();
    assert.equal(meta2.ok, true);
    assert.equal(meta2.data.engine_version, 2);
    assert.equal(meta2.data.cases.length, 1);
    assert.equal(meta2.data.cases[0].case_id, 'DEMO-001');
    assert.equal(meta2.data.cases[0].model_version, 1);
    assert.equal(meta2.data.cases[0].has_outcome, true);
    assert.equal(meta2.data.log_verify.ok, true);
    assert.equal(meta2.data.log_entries.length, 4);
    assert.deepEqual(
      meta2.data.log_entries.map((e) => e.type),
      ['decision', 'outcome', 'error_attribution', 'learning_update']
    );

    const replay2 = await (
      await fetch(`${srv2.baseUrl}/api/cases/DEMO-001/replay`, {
        method: 'POST',
      })
    ).json();
    assert.equal(replay2.ok, true);
    assert.equal(replay2.data.ok, true);
  } finally {
    srv2.cleanup();
  }
});
