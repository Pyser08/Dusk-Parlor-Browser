// 켤 판을 골라 켠다. 설치한 뒤로 새 판을 받아 두었으면 그것을 켠다(versions.mjs).
// 이 파일은 설치 파일을 다시 돌릴 때만 바뀌므로, 새 판도 여기서 부르는 그대로 켜질 수 있어야 한다: main.mjs의 run(info)이
// 'again'으로 끝나면 다시 고르고, 'bad'로 끝나거나 처음부터 못 켜지면 그 판을 버린다.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { versions } from './versions.mjs';

const base = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '');
const data = process.env.PARLOR_PROFILE && path.dirname(path.resolve(process.env.PARLOR_PROFILE));
// 설치해서 쓸 때만 스스로 새 판을 받는다. 개발하는 폴더에서는 받지 않는다. PARLOR_UPDATE=0이면 끈다
const on = data && process.env.PARLOR_UPDATE !== '0' && !existsSync(path.join(base, '..', 'relay', 'relay.mjs'));
const all = versions(base, on ? path.join(data, 'app') : null);

for (;;) {
  const { v, dir, fresh } = all.pick();
  let end;
  try {
    const { run } = await import(pathToFileURL(path.join(dir, 'src', 'main.mjs')).href);
    end = await run({ v, fresh, versions: on ? all : null });
  } catch (e) {
    if (!fresh) throw e;
    console.error('[parlor]', e);
    end = 'bad';
  }
  if (end === 'bad') { console.error(`[parlor] 새 판(${v})이 켜지지 않아 예전 판으로 돌아가요`); all.spoil(v); }
  else if (end !== 'again') break;
}
