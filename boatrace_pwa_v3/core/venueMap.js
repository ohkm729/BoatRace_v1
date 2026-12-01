/**
 * core/venueMap.js
 * 場名（「常滑」等）⇔ 場コード（"08"）変換ユーティリティ
 * 純粋関数のみで構成（DOM依存なし）
 */

export const VENUES = Object.freeze([
  { code: '01', name: '桐生' },
  { code: '02', name: '戸田' },
  { code: '03', name: '江戸川' },
  { code: '04', name: '平和島' },
  { code: '05', name: '多摩川' },
  { code: '06', name: '浜名湖' },
  { code: '07', name: '蒲郡' },
  { code: '08', name: '常滑' },
  { code: '09', name: '津' },
  { code: '10', name: '三国' },
  { code: '11', name: 'びわこ' },
  { code: '12', name: '住之江' },
  { code: '13', name: '尼崎' },
  { code: '14', name: '鳴門' },
  { code: '15', name: '丸亀' },
  { code: '16', name: '児島' },
  { code: '17', name: '宮島' },
  { code: '18', name: '徳山' },
  { code: '19', name: '下関' },
  { code: '20', name: '若松' },
  { code: '21', name: '芦屋' },
  { code: '22', name: '福岡' },
  { code: '23', name: '唐津' },
  { code: '24', name: '大村' },
]);

const NAME_TO_CODE = new Map(VENUES.map((v) => [v.name, v.code]));
const CODE_TO_NAME = new Map(VENUES.map((v) => [v.code, v.name]));

/**
 * 場名（または場コード）から2桁場コード（"01"〜"24"）を取得する
 * @param {string} venueOrCode
 * @returns {string} 不明時は '00'
 */
export function getVenueCode(venueOrCode) {
  if (venueOrCode === null || venueOrCode === undefined) return '00';
  const s = String(venueOrCode).trim();
  if (NAME_TO_CODE.has(s)) return NAME_TO_CODE.get(s);
  if (/^\d{1,2}$/.test(s)) {
    const padded = s.padStart(2, '0');
    if (CODE_TO_NAME.has(padded)) return padded;
  }
  return '00';
}

/**
 * 場コードから場名を取得する
 * @param {string} code
 * @returns {string|null}
 */
export function getVenueName(code) {
  const normalized = getVenueCode(code);
  return CODE_TO_NAME.get(normalized) || null;
}

/**
 * YYYY-MM-DD を YYYYMMDD へ変換する
 * @param {string} dateStr
 * @returns {string}
 */
export function formatHd(dateStr) {
  return String(dateStr || '').replace(/-/g, '').slice(0, 8);
}
