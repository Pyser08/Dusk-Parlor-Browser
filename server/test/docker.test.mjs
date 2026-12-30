import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('도커 파일 둘은 포트와 이름만 다르다', () => {
  const read = (p) => readFileSync(new URL('../../docker/' + p, import.meta.url), 'utf8').replace(/\r\n/g, '\n').split('\n').slice(1).join('\n');
  assert.equal(read('risubard/docker-compose.override.yml').replaceAll('7777:7777"', '6001:6001"').replace('risuai:7777', 'risuai:6001').replace('(7777 포트)', '(6001 포트)'), read('docker-compose.override.yml'));
});
