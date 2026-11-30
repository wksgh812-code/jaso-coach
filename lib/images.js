// 세로로 긴 공고 이미지를 Claude 비전 입력에 맞게 잘라 JPEG 타일로 변환
import sharp from 'sharp';

const MAX_W = 1000;      // 글자 판독에 충분한 폭
const TILE_H = 1400;     // 타일 높이 (긴 변 1568px 이하 유지)
const OVERLAP = 80;      // 경계에 걸린 줄이 잘리지 않도록 겹침
export const MAX_TILES = 20;

export async function toTiles(buffer) {
  const img = sharp(buffer, { limitInputPixels: 80_000_000 }).rotate();
  const meta = await img.metadata();
  if (!meta.width || !meta.height) throw new Error('이미지를 읽을 수 없습니다.');
  const scale = Math.min(1, MAX_W / meta.width);
  const width = Math.round(meta.width * scale);
  const height = Math.round(meta.height * scale);
  const resized = await img.resize({ width }).flatten({ background: '#ffffff' }).jpeg({ quality: 85 }).toBuffer();

  const tiles = [];
  for (let top = 0; top < height && tiles.length < MAX_TILES; top += TILE_H - OVERLAP) {
    const h = Math.min(TILE_H, height - top);
    if (h < 40 && tiles.length) break;
    const tile = await sharp(resized).extract({ left: 0, top, width, height: h }).jpeg({ quality: 85 }).toBuffer();
    tiles.push({ media_type: 'image/jpeg', data: tile.toString('base64') });
    if (top + h >= height) break;
  }
  return tiles;
}
