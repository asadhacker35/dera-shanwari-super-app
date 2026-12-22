import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('Per-app branding logos and PWA icon assets exist for customer, counter, waiter, admin, and rider', () => {
  const expected: Record<string, string[]> = {
    customer: [
      'customer-logo-original.png',
      'customer-icon-192.png',
      'customer-icon-512.png',
      'customer-maskable-512.png',
      'apple-touch-icon.png',
      'favicon.png',
    ],
    counter: [
      'counter-logo.svg',
      'counter-icon-192.png',
      'counter-icon-512.png',
      'counter-maskable-512.png',
      'apple-touch-icon.png',
      'favicon.png',
    ],
    waiter: [
      'waiter-logo.svg',
      'waiter-icon-192.png',
      'waiter-icon-512.png',
      'waiter-maskable-512.png',
      'apple-touch-icon.png',
      'favicon.png',
    ],
    admin: [
      'admin-logo.svg',
      'admin-icon-192.png',
      'admin-icon-512.png',
      'admin-maskable-512.png',
      'apple-touch-icon.png',
      'favicon.png',
    ],
    rider: [
      'rider-icon-192.png',
      'rider-icon-512.png',
      'rider-maskable-512.png',
      'apple-touch-icon.png',
      'favicon.png',
    ],
  };

  for (const [app, files] of Object.entries(expected)) {
    const dir = path.resolve(process.cwd(), 'public', 'branding', app);
    assert.equal(fs.existsSync(dir), true, `Missing branding directory for ${app}`);
    for (const file of files) {
      const fullPath = path.join(dir, file);
      assert.equal(fs.existsSync(fullPath), true, `Missing branding file ${fullPath}`);
      assert.ok(fs.statSync(fullPath).size > 200, `Empty branding file ${fullPath}`);
    }
  }
});

test('.env.example uses blank placeholders only and .gitignore excludes sensitive files', () => {
  const envExample = fs.readFileSync(path.resolve(process.cwd(), '.env.example'), 'utf8');
  assert.match(envExample, /GEMINI_API_KEY=""/);
  assert.match(envExample, /APP_URL=""/);
  assert.match(envExample, /FIREBASE_SERVICE_ACCOUNT_JSON=""/);
  assert.doesNotMatch(envExample, /AIza|BEGIN PRIVATE KEY|MY_GEMINI_API_KEY/);

  const gitignore = fs.readFileSync(path.resolve(process.cwd(), '.gitignore'), 'utf8');
  assert.match(gitignore, /\.env\*/);
  assert.match(gitignore, /node_modules\//);
  assert.match(gitignore, /dist\//);
});

test('firestore.rules secures khataTransactions, immutable audit logs, and Admin/Owner RBAC', () => {
  const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  assert.match(rules, /match \/khataTransactions\/\{txId\}[\s\S]*allow delete:\s*if isOwner\(\);/);
  assert.match(rules, /match \/auditLogs\/\{logId\}[\s\S]*allow update, delete:\s*if false;/);
  assert.match(rules, /function isCounter\(\)/);
  assert.match(rules, /function isAdmin\(\)/);
  assert.match(rules, /function isOwner\(\)/);
});
