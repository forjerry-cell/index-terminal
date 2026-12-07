process.env.TZ = 'Asia/Taipei';

import { NextResponse } from 'next/server';
import puppeteerCore from 'puppeteer-core';
import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer';
import { createClient } from '@supabase/supabase-js';
import { getStrategyProduct } from '@/lib/strategy-products';

// Supabase Client（從 futures_prices 讀取 MC 推送的行情作為備援）
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
const supabase = createClient(supabaseUrl, supabaseKey);


export const maxDuration = 60;

type ScrapedRow = {
  strategyName: string;
  product: string;
  position: number;
  price: string;
  triggerTime: string;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function launchBrowser() {
  try {
    return await puppeteerCore.launch({
      args: chromium.args,
      defaultViewport: { width: 1920, height: 10800 },
      executablePath: await chromium.executablePath(),
      headless: true,
    });
  } catch {
    return await puppeteer.launch({
      headless: true,
      defaultViewport: { width: 1920, height: 10800 },
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
    });
  }
}

async function login(page: import('puppeteer').Page) {
  const username = process.env.ADMIN_CRAWLER_USER || 'fubon_jerry';
  const password = process.env.ADMIN_CRAWLER_PASS || 'Qwer1234';

  await page.setDefaultNavigationTimeout(30000);
  await page.setExtraHTTPHeaders({
    'Accept-Language': 'zh-TW,zh;q=0.9,en-US;q=0.8,en;q=0.7',
  });

  await page.goto('https://strategy-center-admin.fbwinner.app/', { waitUntil: 'networkidle2' });
  await page.waitForSelector('input', { timeout: 10000 });

  const inputs = await page.$$('input');
  if (inputs.length < 2) {
    throw new Error('Login form not found');
  }

  await inputs[0].type(username);
  await inputs[1].type(password);

  try {
    await page.click('button[type="submit"]');
  } catch {
    const buttons = await page.$$('button');
    for (const btn of buttons) {
      const text = await page.evaluate((el) => el.textContent || '', btn);
      if (text.includes('Login') || text.includes('登入') || text.includes('Submit')) {
        await btn.click();
        break;
      }
    }
  }

  await page.waitForSelector('table', { timeout: 15000 });
  await sleep(1500);
}

async function scrapeData(
  page: import('puppeteer').Page,
  displayNames: string[],
  overrideMap: Record<string, string>
): Promise<ScrapedRow[]> {
  const allData = new Map<string, ScrapedRow>();
  const targetSet = new Set(displayNames);
  const normalizedTargetEntries = displayNames.map((name) => [name.trim().toUpperCase(), name] as const);

  for (let pageNum = 1; pageNum <= 5; pageNum++) {
    const pageResults = await page.evaluate(async (targets) => {
      const scrollContainer =
        document.querySelector('.ant-table-body') ||
        document.querySelector('.ant-table-content') ||
        document.querySelector('div[style*="overflow"]') ||
        document.querySelector('table')?.parentElement;

      const localMap = new Map<string, ScrapedRow>();

      const extract = () => {
        const headers = Array.from(document.querySelectorAll('table thead th')).map(
          (th) => th.textContent?.trim() || '',
        );

        const idxDisplayName = headers.findIndex((h) => h.includes('顯示名稱'));
        const idxStrategyName = headers.findIndex((h) => h.includes('策略名稱'));
        const idxProduct = headers.findIndex((h) => h.includes('策略商品'));
        const idxPosition = headers.findIndex((h) => h.includes('目前部位'));
        const idxPrice = headers.findIndex((h) => h.includes('訊號價格') || h.includes('觸發價格'));
        const idxTriggerTime = headers.findIndex((h) => h.includes('觸發時間'));

        document.querySelectorAll('table tbody tr').forEach((row) => {
          const cells = Array.from(row.querySelectorAll('td'));
          if (cells.length < 5) return;

          const sName =
            idxStrategyName !== -1 && cells[idxStrategyName]
              ? cells[idxStrategyName].innerText?.trim() || ''
              : cells[2]?.innerText?.trim() || '';
          
          const dName = 
            idxDisplayName !== -1 && cells[idxDisplayName]
              ? cells[idxDisplayName].innerText?.trim() || ''
              : '';

          if ((!sName || sName === '-') && (!dName || dName === '-')) return;

          // 判斷是否符合使用者上傳的名單（先精確比對，再以忽略大小寫與空白比對）
          const targetArray = targets || [];
          const normalizedMap = new Map<string, string>(
            targetArray.map((name: string) => [name.trim().toUpperCase(), name])
          );
          let matchedName = sName;

          if (targetArray.includes(dName)) {
            matchedName = dName;
          } else if (targetArray.includes(sName)) {
            matchedName = sName;
          } else if (dName && normalizedMap.has(dName.trim().toUpperCase())) {
            matchedName = normalizedMap.get(dName.trim().toUpperCase())!;
          } else if (sName && normalizedMap.has(sName.trim().toUpperCase())) {
            matchedName = normalizedMap.get(sName.trim().toUpperCase())!;
          } else {
            // 如果都不在名單內，還是先暫存下來，後續 filter 會濾掉
            matchedName = dName || sName;
          }

          localMap.set(matchedName, {
            strategyName: matchedName,
            product:
              idxProduct !== -1 && cells[idxProduct]
                ? cells[idxProduct].innerText?.trim() || ''
                : cells[5]?.innerText?.trim() || '',
            position: Number(cells[idxPosition]?.innerText?.replace(/,/g, '').trim() || '0'),
            price: cells[idxPrice]?.innerText?.trim() || '',
            triggerTime: (cells[idxTriggerTime]?.innerText || '').toString().trim(),
          });
        });
      };

      for (let step = 0; step < 3; step++) {
        extract();
        if (scrollContainer) {
          (scrollContainer as HTMLElement).scrollTop += 1500;
        }
        await new Promise((resolve) => setTimeout(resolve, 600));
      }

      return Array.from(localMap.values());
    }, displayNames);

    pageResults.forEach((item) => allData.set(item.strategyName, item));

    const foundCount = Array.from(allData.keys()).filter((name) => targetSet.has(name)).length;
    if (foundCount >= displayNames.length) break;

    const buttons = await page.$$('button.mantine-Pagination-control');
    let clicked = false;
    for (const btn of buttons) {
      const txt = await page.evaluate((el) => (el as HTMLElement).innerText || '', btn);
      if (txt === '>') {
        const isDisabled = await page.evaluate((el) => (el as HTMLButtonElement).disabled, btn);
        if (!isDisabled) {
          await btn.click();
          await sleep(2000);
          clicked = true;
        }
        break;
      }
    }

    if (!clicked) break;
  }

  const normalizedTargetMap = new Map<string, string>(normalizedTargetEntries);

  return Array.from(allData.values())
    .filter((row) => targetSet.has(row.strategyName) || normalizedTargetMap.has(row.strategyName.trim().toUpperCase()))
    .map((row) => {
      const canonicalName = targetSet.has(row.strategyName)
        ? row.strategyName
        : normalizedTargetMap.get(row.strategyName.trim().toUpperCase()) || row.strategyName;
      return {
        ...row,
        strategyName: canonicalName,
        product: getStrategyProduct(canonicalName, row.product, overrideMap),
      };
    });
}

/**
 * 從 Supabase futures_prices 讀取 MC (MultiCharts) 推送的即時行情
 * 相容新欄位 (day_deal/night_deal/stwn_deal) 與舊欄位 (tx_price/sgx_price)
 */
async function fetchMarketPricesFromDB() {
  try {
    const { data: dbRows, error: dbError } = await supabase
      .from('futures_prices')
      .select('day_deal, night_deal, stwn_deal, tx_price, sgx_price, updated_at, session')
      .eq('id', 1)
      .single();

    if (dbError || !dbRows) {
      console.error('[admin-crawler] 讀取 Supabase 行情失敗:', dbError?.message);
      return null;
    }

    // 優先使用新欄位，若不存在則 fallback 到舊欄位
    const rawDay = dbRows.day_deal ?? (dbRows.session === '日盤' ? dbRows.tx_price : null);
    const rawNight = dbRows.night_deal ?? (dbRows.session === '夜盤' ? dbRows.tx_price : null);
    const rawStwn = dbRows.stwn_deal ?? dbRows.sgx_price;

    return {
      dayDeal: typeof rawDay === 'number' ? rawDay : null,
      nightDeal: typeof rawNight === 'number' ? rawNight : null,
      stwnDeal: typeof rawStwn === 'number' ? rawStwn : null,
      updatedAt: dbRows.updated_at || new Date().toISOString(),
    };
  } catch (err) {
    console.error('[admin-crawler] fetchMarketPricesFromDB 例外:', err);
    return null;
  }
}

export async function POST(req: Request) {
  let browser: import('puppeteer').Browser | import('puppeteer-core').Browser | null = null;

  try {
    const { displayNames, productMap: clientProductMap } = await req.json();

    if (!displayNames || !Array.isArray(displayNames) || displayNames.length === 0) {
      return NextResponse.json({ success: false, error: '請提供有效的策略名稱清單' }, { status: 400 });
    }

    // 建立本次請求專用的策略商品對照表，避免全域狀態殘留或跨請求污染
    const overrideMap: Record<string, string> = {};

    // 先從 Supabase 載入共用策略商品對照表（僅當具備 service role key 時才可列出使用者）
    if (process.env.SUPABASE_SERVICE_ROLE_KEY) {
      try {
        const { data: usersData, error: listError } = await supabase.auth.admin.listUsers({
          page: 1,
          perPage: 1000,
        });
        const users = usersData?.users;
        if (!listError && users) {
          const forJerry = users.find((u: { email?: string }) => u.email === 'forjerry@gmail.com');
          if (forJerry) {
            const metadata = (forJerry.user_metadata || {}) as Record<string, unknown>;
            const productMapRaw = metadata.strategy_product_map;
            if (productMapRaw && typeof productMapRaw === 'object') {
              for (const [key, value] of Object.entries(productMapRaw as Record<string, string>)) {
                const cleanKey = key.replace(/^\uFEFF/, '').trim();
                const cleanVal = typeof value === 'string' ? value.trim() : '';
                if (cleanKey && cleanVal) {
                  overrideMap[cleanKey] = cleanVal;
                }
              }
            }
          }
        }
      } catch (err) {
        console.error('[admin-crawler] 載入共用策略對照表失敗:', err);
      }
    }

    // 若前端有直接傳入最新的 productMap，優先覆寫使用
    if (clientProductMap && typeof clientProductMap === 'object') {
      for (const [key, value] of Object.entries(clientProductMap as Record<string, unknown>)) {
        const cleanKey = key.replace(/^\uFEFF/, '').trim();
        const cleanVal = typeof value === 'string' ? value.trim() : '';
        if (cleanKey && cleanVal) {
          overrideMap[cleanKey] = cleanVal;
        }
      }
    }

    browser = await launchBrowser();
    const page = await browser.newPage();

    // 強制設定為台灣時區，確保爬取的觸發時間為台北時間
    await page.emulateTimezone('Asia/Taipei');

    await login(page);
    const data = await scrapeData(page, displayNames, overrideMap);
    await page.close();

    // 從 Supabase 讀取 MC 推送的即時行情（唯一行情來源）
    const marketPrices = await fetchMarketPricesFromDB();

    return NextResponse.json({ success: true, data, marketPrices });
  } catch (error: any) {
    console.error('Crawler Error:', error);
    return NextResponse.json({ success: false, error: error.message || 'Crawler failed' }, { status: 500 });
  } finally {
    if (browser) {
      await browser.close();
    }
  }
}
