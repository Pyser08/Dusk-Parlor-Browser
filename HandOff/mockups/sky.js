// RisuAI '오로라' 테마의 하늘을 우리 식으로 다시 그린 것: 점으로 찍은 밤하늘이 아래로 갈수록 흩어진다
{
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  globalThis.sky = (dark) => {
    const W = 440; const H = 340; const S = 2; const n = 5; const cv = document.createElement('canvas'); cv.width = W * S; cv.height = H * S; const g = cv.getContext('2d'); g.scale(S, S); let r = 7; const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647;
    const top = dark ? [30, 38, 104] : [112, 143, 240]; const low = dark ? [74, 52, 138] : [240, 196, 226]; const glow = dark ? [118, 236, 200] : [255, 255, 255]; const glow2 = dark ? [185, 168, 255] : [255, 214, 232];
    for (let y = 0; y < H; y += n) for (let x = 0; x < W; x += n) {
      const v = y / H; let c = mix(top, low, Math.min(1, v * 1.5)); let a = 1;
      for (const [k, f, col] of [[0.24, 1.1, glow], [0.42, 1.7, glow2]]) { const mid = H * (k + 0.09 * Math.sin(x * 0.011 * f + k * 9) + 0.035 * Math.sin(x * 0.034 * f)); const d = (mid - y) / H; const s = d > 0 ? Math.exp(-d * 9) : Math.exp(d * 46); c = mix(c, col, s * (0.5 + 0.3 * Math.sin(x * 0.09 * f + k * 20))); }
      if (rnd() > 0.992 && v < 0.6) c = [255, 255, 255];
      const fade = Math.max(0, 1 - v * 1.02); a = fade; if (rnd() > fade * 1.5) continue; g.fillStyle = `rgba(${c.map(Math.round)},${a})`; g.beginPath(); g.arc(x + n / 2, y + n / 2, n * (0.2 + 0.36 * fade), 0, 7); g.fill();
    }
    return cv.toDataURL();
  };
}
