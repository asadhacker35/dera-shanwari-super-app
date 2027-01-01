import test from 'node:test';
import assert from 'node:assert/strict';
import {matchTableFromQr, parseTableQrPayload} from '../../src/lib/tableQrParser';

test('parseTableQrPayload parses official restaurant table URLs with query params', () => {
  const res = parseTableQrPayload('https://derashanwariss.cc.cd/?tableId=table_7&table=7');
  assert.deepEqual(res, {
    tableId: 'table_7',
    tableNumber: '7',
    raw: 'https://derashanwariss.cc.cd/?tableId=table_7&table=7',
  });
});

test('parseTableQrPayload parses alternate query params and paths', () => {
  assert.equal(parseTableQrPayload('https://example.com/?t=12')?.tableNumber, '12');
  assert.equal(parseTableQrPayload('https://example.com/?tbl=VIP-1')?.tableNumber, 'VIP-1');
  assert.equal(parseTableQrPayload('https://example.com/table/4')?.tableNumber, '4');
  assert.equal(parseTableQrPayload('https://example.com/t/9')?.tableNumber, '9');
  assert.equal(parseTableQrPayload('/?table=3')?.tableNumber, '3');
});

test('parseTableQrPayload parses hash URLs, JSON payloads, and plain labels', () => {
  assert.equal(parseTableQrPayload('#table-5')?.tableNumber, '5');
  assert.equal(parseTableQrPayload('https://example.com/#/menu?table=8')?.tableNumber, '8');
  assert.deepEqual(parseTableQrPayload('{"tableNumber":6,"tableId":"custom_6"}'), {
    tableId: 'custom_6',
    tableNumber: '6',
    raw: '{"tableNumber":6,"tableId":"custom_6"}',
  });
  assert.equal(parseTableQrPayload('Table 11')?.tableNumber, '11');
  assert.equal(parseTableQrPayload('T-2')?.tableNumber, '2');
  assert.equal(parseTableQrPayload('14')?.tableNumber, '14');
});

test('parseTableQrPayload rejects unrelated URLs, Wi-Fi payloads, and garbage', () => {
  assert.equal(parseTableQrPayload(''), null);
  assert.equal(parseTableQrPayload('   '), null);
  assert.equal(parseTableQrPayload('https://google.com/search?q=karahi'), null);
  assert.equal(parseTableQrPayload('WIFI:S:DeraWifi;T:WPA;P:secret;;'), null);
  assert.equal(parseTableQrPayload('mailto:test@example.com'), null);
  assert.equal(parseTableQrPayload('random sentence without table'), null);
});

test('matchTableFromQr matches by id first, then normalized table number', () => {
  const tables = [
    {id: 'tbl_a', number: '1'},
    {id: 'table_5', number: '5'},
    {id: 'vip_doc', number: 'VIP-2'},
  ];
  assert.equal(matchTableFromQr({tableId: 'tbl_a', tableNumber: '99'}, tables)?.id, 'tbl_a');
  assert.equal(matchTableFromQr({tableId: null, tableNumber: '5'}, tables)?.id, 'table_5');
  assert.equal(matchTableFromQr({tableId: null, tableNumber: 'vip-2'}, tables)?.id, 'vip_doc');
  assert.equal(matchTableFromQr({tableId: 'missing', tableNumber: '42'}, tables), null);
});
