import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeWhatsAppOrderFingerprint,
  parseWhatsAppOrderText,
} from '../../src/lib/whatsappOrderParser.ts';

// QA Developer, 27 Dec 2026. WhatsApp order aur Admin event message check.

const root = path.resolve(import.meta.dirname, '..', '..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

const menu = [
  {
    id: 'pizza-1',
    name: 'Chicken Pizza',
    pricePkr: 1200,
    available: true,
    categoryId: 'pizza',
    categoryName: 'Pizza',
    description: '',
    imageUrl: '',
  },
];

const message = [
  'Dera Shanwari Order #3001',
  'Name: Ahmed',
  'Phone: 03001234567',
  'Address: Main Bazaar Seeray',
  'Items:',
  '2 x Chicken Pizza',
].join('\n');

test('WhatsApp order parse: item quantity aur menu price sahi', () => {
  const parsed = parseWhatsAppOrderText(message, menu as never, 150);
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.items[0].quantity, 2);
  assert.equal(parsed.items[0].unitPricePkr, 1200);
  assert.equal(parsed.subtotalPkr, 2400);
});

test('WhatsApp duplicate rok: wahi message fingerprint aik', () => {
  assert.equal(
    computeWhatsAppOrderFingerprint(message),
    computeWhatsAppOrderFingerprint(message.replace(/\n/g, '\r\n')),
  );
  assert.notEqual(
    computeWhatsAppOrderFingerprint(message),
    computeWhatsAppOrderFingerprint(message.replace('2 x', '3 x')),
  );
});

test('WhatsApp Admin agent: order event message asal record se, secret code mein nahi', () => {
  const server = read('server.ts');
  const allSrc = server + read('src/components/WhatsAppOrderBotView.tsx');
  assert.match(
    allSrc,
    /whatsapp[\s\S]{0,200}(admin|event|notify)|(admin|event|notify)[\s\S]{0,200}whatsapp/i,
  );
  assert.doesNotMatch(server, /WHATSAPP.*(token|secret)\s*=\s*['"][A-Za-z0-9_-]{16,}['"]/i);
  // Custom number setup env se aaye, farzi integration dawa nahi
  assert.match(
    server,
    /WHATSAPP_[A-Z_]+/,
    'server mein WhatsApp custom number env setup nahi mila, Admin event message abhi asal raaste se nahi jayega',
  );
});
