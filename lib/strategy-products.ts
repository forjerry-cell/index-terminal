/**
 * 策略名稱與指定策略商品的對照表（硬編碼預設值）
 * 依據管理員指定之商品對應規格
 */
export const STRATEGY_PRODUCT_MAP: Record<string, string> = {
  'A04': '微型台指',
  'B01': '微型台指',
  'B02': '小型台指',
  'B03': '微型台指',
  'B05': '微型台指',
  'C02': '小型台指',
  'D01': '微型台指',
  'D02': '微型台指',
  'D06': '小型台指',
  'E041': '微型台指',
  'G01': '小型台指',
  'G02': '微型台指',
  'G021': '小型台指',
  'E02': '微型台指',
  'K02': '小型台指',
  'TWN04': '微型富台',
  'TWN05': '微型富台',
  'X01': '小型台指',
  'Y03': '小型台指',
  'Y05': '微型台指',
  'Z01': '小型台指',
};

/**
 * 運行時覆寫對照表（從系統管理頁面 CSV 上傳後載入，適用於所有帳號）
 * 優先順序高於 STRATEGY_PRODUCT_MAP
 */
export let STRATEGY_PRODUCT_OVERRIDE_MAP: Record<string, string> = {};

/**
 * 設定運行時覆寫對照表
 * @param map 策略名稱 → 策略商品 的對應表
 */
export function setStrategyProductOverrideMap(map: Record<string, string>) {
  STRATEGY_PRODUCT_OVERRIDE_MAP = map;
}

/**
 * 根據策略名稱取得指定的策略商品
 * 優先順序：明確傳入的 overrideMap > 運行時覆寫表 > 硬編碼對照表 > fallback
 * @param strategyName 策略名稱 (例如 A04, B01, TWN04 等)
 * @param fallback 若不在對照表中時使用的備援值
 * @param overrideMap 選填，明確傳入的策略商品覆寫表（優先於全域覆寫表）
 */
export function getStrategyProduct(
  strategyName: string,
  fallback: string = '',
  overrideMap?: Record<string, string>
): string {
  if (!strategyName) return fallback;
  const key = strategyName.trim();
  const upper = key.toUpperCase();

  const lookupInMap = (map: Record<string, string> | undefined): string | null => {
    if (!map) return null;
    if (map[key]) return map[key];
    if (map[upper]) return map[upper];
    for (const [mapKey, mapVal] of Object.entries(map)) {
      const normalizedKey = mapKey.replace(/^\uFEFF/, '').trim().toUpperCase();
      if (normalizedKey === upper && mapVal) {
        return mapVal;
      }
    }
    return null;
  };

  // 先檢查明確傳入的覆寫表（或全域運行時覆寫表）
  const activeOverride = overrideMap ?? STRATEGY_PRODUCT_OVERRIDE_MAP;
  const overrideMatch = lookupInMap(activeOverride);
  if (overrideMatch) {
    return overrideMatch;
  }

  // 若明確傳入空物件或未命中，仍可檢查全域運行時覆寫表（當未傳入時已被上面檢查）
  if (overrideMap && overrideMap !== STRATEGY_PRODUCT_OVERRIDE_MAP) {
    const globalOverrideMatch = lookupInMap(STRATEGY_PRODUCT_OVERRIDE_MAP);
    if (globalOverrideMatch) {
      return globalOverrideMatch;
    }
  }

  // 再檢查硬編碼對照表
  const defaultMatch = lookupInMap(STRATEGY_PRODUCT_MAP);
  if (defaultMatch) {
    return defaultMatch;
  }

  return fallback || strategyName;
}

const CSV_HEADER_NAME_KEYWORDS = new Set([
  '策略名稱',
  '策略',
  '顯示名稱',
  '名稱',
  'strategy',
  'strategyname',
  'strategy_name',
  'displayname',
  'display_name',
  'name',
]);

const CSV_HEADER_PRODUCT_KEYWORDS = new Set([
  '策略商品',
  '商品',
  '商品名稱',
  'product',
  'symbol',
]);

/**
 * 解析單行 CSV（支援雙引號包覆與跳脫引號）
 */
function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

/**
 * 將二進位 CSV 內容解碼為字串（支援 UTF-8 BOM、UTF-8 與台灣 Excel 常見的 Big5）
 */
export function decodeCsvArrayBuffer(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  // 檢查 UTF-8 BOM (EF BB BF)
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // 非合法 UTF-8 時 fallback 為 Big5（Windows Excel 預設 ANSI CSV）
    return new TextDecoder('big5').decode(bytes);
  }
}

/**
 * 解析「策略名稱,策略商品」兩欄式 CSV 文字
 * 會自動跳過空行、# 註解行與常見標題列，並去除重複策略名稱
 */
export function parseStrategyCsvText(rawContent: string): {
  displayNames: string[];
  productMap: Record<string, string>;
} {
  const content = rawContent.replace(/^\uFEFF/, '');
  const lines = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));

  const displayNames: string[] = [];
  const seenNames = new Set<string>();
  const productMap: Record<string, string> = {};

  lines.forEach((line, index) => {
    const cells = splitCsvLine(line);
    const strategyName = (cells[0] || '').replace(/^\uFEFF/, '').trim();
    const product = (cells[1] || '').trim();

    if (!strategyName) return;

    // 跳過常見標題列（僅檢查第一筆有效列）
    if (index === 0) {
      const normalizedCol1 = strategyName.toLowerCase().replace(/\s+/g, '');
      const normalizedCol2 = product.toLowerCase().replace(/\s+/g, '');
      if (
        CSV_HEADER_NAME_KEYWORDS.has(normalizedCol1) &&
        (!normalizedCol2 || CSV_HEADER_PRODUCT_KEYWORDS.has(normalizedCol2))
      ) {
        return;
      }
    }

    const dedupeKey = strategyName.toUpperCase();
    if (!seenNames.has(dedupeKey)) {
      seenNames.add(dedupeKey);
      displayNames.push(strategyName);
    }

    if (product) {
      productMap[strategyName] = product;
    }
  });

  return { displayNames, productMap };
}

/**
 * 玩股網即時行情資料結構
 */
export interface WantgooMarketPrices {
  dayDeal: number | null; // 台指期 (日盤)
  nightDeal: number | null; // 台指期盤後 (夜盤)
  stwnDeal: number | null; // 富台指
  updatedAt?: string;
}

/**
 * 依據台北時間時段計算台指現價與各商品現價
 * 規則：
 * 1. 08:45 ~ 13:45 採用台指期日盤價格 (dayDeal)
 * 2. 15:00 ~ 隔天 05:00 採用台指期盤後價格 (nightDeal)
 * 3. 其餘時段 (休市緩衝) 保留最新可得之成交價 (nightDeal 優先，無則 dayDeal)
 * 4. 微型富台始終採用富台指現價 (stwnDeal)
 */
export function getCurrentMarketPrice(product: string, prices: WantgooMarketPrices | null | undefined): number | null {
  if (!prices) return null;

  // 取得台北時間的時與分
  const now = new Date();
  const utc = now.getTime() + now.getTimezoneOffset() * 60000;
  const taipeiDate = new Date(utc + 8 * 3600000);
  const hour = taipeiDate.getHours();
  const minute = taipeiDate.getMinutes();
  const timeInMinutes = hour * 60 + minute;

  // 08:45 = 8 * 60 + 45 = 525 分鐘
  // 13:45 = 13 * 60 + 45 = 825 分鐘
  // 15:00 = 15 * 60 = 900 分鐘
  // 05:00 = 5 * 60 = 300 分鐘
  const isDaySession = timeInMinutes >= 525 && timeInMinutes <= 825;
  const isNightSession = timeInMinutes >= 900 || timeInMinutes <= 300;

  // 台指期 / 微台現價
  let txPrice: number | null = null;
  if (isDaySession) {
    txPrice = prices.dayDeal ?? prices.nightDeal;
  } else if (isNightSession) {
    txPrice = prices.nightDeal ?? prices.dayDeal;
  } else {
    // 休市期間優先取盤後價格，若無則取日盤價格
    txPrice = prices.nightDeal ?? prices.dayDeal;
  }

  if (product === '小型台指' || product === '微型台指' || product.includes('台指')) {
    return txPrice;
  }

  if (product === '微型富台' || product.includes('富台')) {
    return prices.stwnDeal;
  }

  return null;
}

