// 스킨 파일과 AI에게 줄 설명서를 한 파일로 묶는다: node skins/build.mjs
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
const dir = new URL('.', import.meta.url); const S = {};
for (const f of ['bare', 'ai', 'pocket', 'bard', ...readdirSync(dir).filter((x) => x.endsWith('.html')).map((x) => x.slice(0, -5))]) S[f] ??= readFileSync(new URL(f + '.html', dir), 'utf8').trim();
const g = new URL('../../../docs/parlor-skin/SKILL.md', import.meta.url); const guide = existsSync(g) ? readFileSync(g, 'utf8') : '';
const js = (v) => JSON.stringify(v).replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');
writeFileSync(new URL('../skins.js', dir), `// skins/build.mjs가 만든 파일. 고치려면 skins/*.html과 docs/parlor-skin/SKILL.md를 고친다\nglobalThis.SKINS = ${js(S)};\nglobalThis.GUIDE = ${js(guide)};\n`);
// 설명서가 프로그램과 어긋나지 않게: 부품, 자리, 단추 이름과 기본 틀이 빠졌으면 알린다
const src = readFileSync(new URL('../skin.js', dir), 'utf8'); const app = readFileSync(new URL('../app.js', dir), 'utf8'); const P = new Function('return ' + src.match(/const PARTS = (\{[\s\S]*?\n  \});?/)[1])(); const names = [...Object.keys(P), ...Object.values(P).flatMap((v) => v.replace(/\*/g, '').split(' ')), ...app.match(/const ACT = \{[\s\S]*?\n  \};/)[0].matchAll(/[\s{](\w+): \[/g).map((m) => m[1])];
const lost = [...new Set(names)].filter((n) => !guide.includes('`' + n + '`')); if (lost.length) console.log('설명서에 없는 이름:', lost.join(' ')); for (const l of S.bare.split('\n').slice(1, -1)) if (!guide.includes(l.trim())) console.log('설명서의 기본 틀이 달라요:', l.trim().slice(0, 60));
console.log(Object.keys(S).join(' '), guide.length);
