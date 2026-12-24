import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relPath), 'utf8');
}

test('server exposes role-isolated /api/ai/portal-chat using Gemini Interactions API', () => {
  const server = readProjectFile('server.ts');
  assert.match(server, /app\.post\('\/api\/ai\/portal-chat'/);
  assert.match(server, /model:\s*'gemini-helium'/);
  assert.match(server, /store:\s*false/);
  assert.match(server, /if \(portal === 'admin'\)[\s\S]{0,200}verifyFirebaseIdToken/);
  assert.match(server, /RIDER_FORBIDDEN_KEY_RE/);
  assert.match(server, /Never calculate, ask about, state, or speculate about any order total/);
});

test('PortalAiChatBot never imports @google/genai on the client', () => {
  const bot = readProjectFile('src/components/PortalAiChatBot.tsx');
  assert.doesNotMatch(bot, /@google\/genai/);
  assert.doesNotMatch(bot, /GEMINI_API_KEY/);
  assert.match(bot, /fetch\('\/api\/ai\/portal-chat'/);
});

test('all four portals mount PortalAiChatBot with strict role separation', () => {
  const customer = readProjectFile('src/components/CustomerApp.tsx');
  const counter = readProjectFile('src/components/CounterApp.tsx');
  const admin = readProjectFile('src/components/AdminLayout.tsx');
  const rider = readProjectFile('src/components/RiderApp.tsx');

  assert.match(customer, /<PortalAiChatBot[\s\S]{0,120}portal="customer"/);
  assert.match(counter, /<PortalAiChatBot[\s\S]{0,120}portal="counter"/);
  assert.match(admin, /<PortalAiChatBot[\s\S]{0,120}portal="admin"/);
  assert.match(rider, /<PortalAiChatBot[\s\S]{0,120}portal="rider"/);

  // Rider chatbot context must not leak money or COD keys
  const riderBlock = rider.slice(rider.indexOf('<PortalAiChatBot'), rider.indexOf('<PortalAiChatBot') + 500);
  assert.doesNotMatch(riderBlock, /totalPkr|pricePkr|cash|codAmount|paymentAmount|collectedCash/i);
});
