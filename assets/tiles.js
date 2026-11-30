// 세로로 긴 공고 이미지를 Claude 비전 입력에 맞게 잘라 JPEG 타일로 만든다 (브라우저 canvas)
// 큰 캔버스 하나에 그리지 않고 조각마다 원본에서 바로 잘라 그려 모바일 사파리의 캔버스 크기 제한을 피한다.
export const MAX_W = 1000;     // 글자 판독에 충분한 폭
export const TILE_H = 1400;    // 타일 높이 (긴 변 1568px 이하)
export const OVERLAP = 80;     // 경계에 걸린 줄이 잘리지 않도록 겹침
export const MAX_TILES = 20;

export function tileRects(width, height) {
  const scale = Math.min(1, MAX_W / width);
  const w = Math.round(width * scale), h = Math.round(height * scale);
  const rects = [];
  for (let top = 0; top < h && rects.length < MAX_TILES; top += TILE_H - OVERLAP) {
    const th = Math.min(TILE_H, h - top);
    if (th < 40 && rects.length) break;
    rects.push({ sy: top / scale, sh: th / scale, w, h: th });
    if (top + th >= h) break;
  }
  return { scale, rects };
}

async function loadImage(src) {
  if (src instanceof Blob && 'createImageBitmap' in window) return createImageBitmap(src);
  const url = src instanceof Blob ? URL.createObjectURL(src) : src;
  const img = new Image();
  img.decoding = 'async';
  img.src = url;
  await img.decode();
  return img;
}

/** File/Blob → [{ media_type, data(base64) }] */
export async function fileToTiles(file) {
  const img = await loadImage(file);
  const width = img.width || img.naturalWidth, height = img.height || img.naturalHeight;
  const { rects } = tileRects(width, height);
  const tiles = [];
  for (const r of rects) {
    const c = document.createElement('canvas');
    c.width = r.w; c.height = r.h;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, r.w, r.h);
    ctx.drawImage(img, 0, r.sy, width, r.sh, 0, 0, r.w, r.h);
    tiles.push({ media_type: 'image/jpeg', data: c.toDataURL('image/jpeg', 0.85).split(',')[1] });
  }
  img.close?.();
  return tiles;
}
