'use client';

import { useState, useEffect, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import Navbar from '@/components/Navbar';
import { Upload, Loader2, AlertCircle, Shield } from 'lucide-react';
import {
  getStrategyProduct,
  setStrategyProductOverrideMap,
  decodeCsvArrayBuffer,
  parseStrategyCsvText,
  WantgooMarketPrices,
  getCurrentMarketPrice,
} from '@/lib/strategy-products';

interface ScrapedData {
  strategyName: string;
  product: string;
  position: number;
  price: string;
  triggerTime: string;
}

interface SummaryData {
  product: string;
  totalPosition: number;
  avgPrice: number | null;
  activeCount: number;
}

interface CloudSyncPayload {
  strategy_list?: string;
  strategy_product_map?: Record<string, string>;
  strategy_data?: ScrapedData[];
  strategy_summary?: SummaryData[];
  strategy_last_updated?: string;
  market_prices?: WantgooMarketPrices | null;
}

const LOCAL_STORAGE_KEYS = {
  names: 'system_display_names',
  productMap: 'system_product_map',
  detail: 'system_detail_data',
  summary: 'system_summary_data',
  updatedAt: 'system_last_updated',
  marketPrices: 'system_market_prices',
} as const;

const ADMIN_EMAILS = ['forjerry@gmail.com'];

function parseNames(raw: string | null | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
}

function computeSummary(data: ScrapedData[], productMap?: Record<string, string>): SummaryData[] {
  const summaryMap: Record<
    string,
    { totalPos: number; totalWeightedPrice: number; totalAbsPos: number; activeCount: number }
  > = {};

  data.forEach((item) => {
    const assignedProduct = getStrategyProduct(item.strategyName, item.product, productMap) || '其他';
    const pos = Number(item.position || 0);
    const rawPrice =
      typeof item.price === 'string'
        ? parseFloat(item.price.replace(/,/g, '').trim())
        : Number(item.price);
    const price = !isNaN(rawPrice) && rawPrice > 0 ? rawPrice : 0;

    if (!summaryMap[assignedProduct]) {
      summaryMap[assignedProduct] = { totalPos: 0, totalWeightedPrice: 0, totalAbsPos: 0, activeCount: 0 };
    }

    summaryMap[assignedProduct].totalPos += pos;

    // 針對有持倉部位（非 0 口）且有有效訊號價格的策略進行口數加權計算
    if (pos !== 0 && price > 0) {
      const absPos = Math.abs(pos);
      summaryMap[assignedProduct].totalWeightedPrice += absPos * price;
      summaryMap[assignedProduct].totalAbsPos += absPos;
      summaryMap[assignedProduct].activeCount += 1;
    }
  });

  return Object.keys(summaryMap).map((product) => {
    const info = summaryMap[product];
    const avgPrice = info.totalAbsPos > 0 ? info.totalWeightedPrice / info.totalAbsPos : null;
    return {
      product,
      totalPosition: info.totalPos,
      avgPrice: avgPrice !== null ? Number(avgPrice.toFixed(2)) : null,
      activeCount: info.activeCount,
    };
  });
}

function saveCacheToLocal(
  names: string[],
  detail: ScrapedData[],
  summary: SummaryData[],
  lastUpdated: string,
  marketPrices?: WantgooMarketPrices | null,
  productMap?: Record<string, string>
) {
  localStorage.setItem(LOCAL_STORAGE_KEYS.names, JSON.stringify(names));
  localStorage.setItem(LOCAL_STORAGE_KEYS.detail, JSON.stringify(detail));
  localStorage.setItem(LOCAL_STORAGE_KEYS.summary, JSON.stringify(summary));
  localStorage.setItem(LOCAL_STORAGE_KEYS.updatedAt, lastUpdated);
  if (marketPrices) {
    localStorage.setItem(LOCAL_STORAGE_KEYS.marketPrices, JSON.stringify(marketPrices));
  }
  if (productMap) {
    localStorage.setItem(LOCAL_STORAGE_KEYS.productMap, JSON.stringify(productMap));
  }
}

async function callSystemCacheApi(method: 'GET' | 'POST', payload?: CloudSyncPayload) {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session) throw new Error('No active session');

  if (method === 'GET') {
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();
    if (error || !user) throw new Error(error?.message || 'failed to load user metadata');
    const metadata = user.user_metadata || {};
    return {
      strategy_list: typeof metadata.strategy_list === 'string' ? metadata.strategy_list : '',
      strategy_product_map:
        metadata.strategy_product_map && typeof metadata.strategy_product_map === 'object'
          ? (metadata.strategy_product_map as Record<string, string>)
          : {},
      strategy_data: Array.isArray(metadata.strategy_data) ? metadata.strategy_data : [],
      strategy_summary: Array.isArray(metadata.strategy_summary) ? metadata.strategy_summary : [],
      strategy_last_updated: typeof metadata.strategy_last_updated === 'string' ? metadata.strategy_last_updated : '',
      market_prices: (metadata.market_prices as WantgooMarketPrices) || null,
    };
  }

  const { data, error } = await supabase.auth.updateUser({ data: payload || {} });
  if (error) throw new Error(error.message);
  const metadata = data.user?.user_metadata || {};
  return {
    strategy_list: typeof metadata.strategy_list === 'string' ? metadata.strategy_list : '',
    strategy_product_map:
      metadata.strategy_product_map && typeof metadata.strategy_product_map === 'object'
        ? (metadata.strategy_product_map as Record<string, string>)
        : {},
    strategy_data: Array.isArray(metadata.strategy_data) ? metadata.strategy_data : [],
    strategy_summary: Array.isArray(metadata.strategy_summary) ? metadata.strategy_summary : [],
    strategy_last_updated: typeof metadata.strategy_last_updated === 'string' ? metadata.strategy_last_updated : '',
    market_prices: (metadata.market_prices as WantgooMarketPrices) || null,
  };
}

export default function SystemManagementPage() {
  const [loading, setLoading] = useState(true);
  const [isAdmin, setIsAdmin] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [syncStatus, setSyncStatus] = useState<'idle' | 'syncing' | 'synced' | 'error'>('idle');
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [strategyProductMap, setStrategyProductMap] = useState<Record<string, string>>({});

  const [strategyNames, setStrategyNames] = useState<string[]>([]);
  const [detailData, setDetailData] = useState<ScrapedData[]>([]);
  const [summaryData, setSummaryData] = useState<SummaryData[]>([]);
  const [marketPrices, setMarketPrices] = useState<WantgooMarketPrices | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string>('');

  const isFetchingRef = useRef(false);
  const strategyProductMapRef = useRef<Record<string, string>>({});
  const latestFetchIdRef = useRef(0);
  const pendingFetchRef = useRef<{ names: string[]; productMap: Record<string, string> } | null>(null);

  const applyProductMapToDetail = (rawDetail: ScrapedData[], map: Record<string, string>) => {
    const normalized: ScrapedData[] = rawDetail.map((item) => ({
      ...item,
      product: getStrategyProduct(item.strategyName, item.product, map),
    }));
    const summary = computeSummary(normalized, map);
    setDetailData(normalized);
    setSummaryData(summary);
    return { normalized, summary };
  };

  const syncToCloud = async (payload: CloudSyncPayload) => {
    setSyncStatus('syncing');
    try {
      await callSystemCacheApi('POST', payload);
      setSyncStatus('synced');
      return true;
    } catch (error) {
      console.error('Cloud sync error:', error);
      setSyncStatus('error');
      return false;
    }
  };

  const fetchData = async (
    names: string[],
    options?: { silent?: boolean; productMap?: Record<string, string>; force?: boolean }
  ) => {
    if (!names || names.length === 0) return;

    const activeProductMap = options?.productMap ?? strategyProductMapRef.current;

    if (isFetchingRef.current) {
      // 若為使用者主動上傳新名單，排入待執行佇列，確保不會被背景爬取吃掉
      if (options?.force) {
        pendingFetchRef.current = { names, productMap: activeProductMap };
        setUploading(true);
      }
      return;
    }

    const fetchId = ++latestFetchIdRef.current;
    isFetchingRef.current = true;
    if (!options?.silent) setUploading(true);

    try {
      const response = await fetch('/api/admin-crawler', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayNames: names,
          productMap: activeProductMap,
        }),
      });

      const result = await response.json();
      if (!result.success || !Array.isArray(result.data)) {
        throw new Error(result.error || 'Crawler failed');
      }

      // 若在等待期間有更新的上傳請求，忽略此過時結果
      if (fetchId !== latestFetchIdRef.current) {
        return;
      }

      const latestMap =
        Object.keys(strategyProductMapRef.current).length > 0 ? strategyProductMapRef.current : activeProductMap;
      const { normalized: data, summary } = applyProductMapToDetail(result.data, latestMap);
      const updatedAt = new Date().toLocaleString('zh-TW', { hour12: false });
      const fetchedMarketPrices: WantgooMarketPrices | null = result.marketPrices || null;

      if (fetchedMarketPrices) {
        setMarketPrices(fetchedMarketPrices);
      }
      setLastUpdated(updatedAt);
      saveCacheToLocal(names, data, summary, updatedAt, fetchedMarketPrices, latestMap);

      await syncToCloud({
        strategy_list: names.join(','),
        strategy_product_map: latestMap,
        strategy_data: data,
        strategy_summary: summary,
        strategy_last_updated: updatedAt,
        market_prices: fetchedMarketPrices,
      });
    } catch (err) {
      console.error('Fetch error:', err);
      setSyncStatus('error');
    } finally {
      isFetchingRef.current = false;
      const pending = pendingFetchRef.current;
      if (pending) {
        pendingFetchRef.current = null;
        void fetchData(pending.names, { silent: false, productMap: pending.productMap, force: true });
      } else if (!options?.silent) {
        setUploading(false);
      }
    }
  };

  useEffect(() => {
    async function init() {
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user || !ADMIN_EMAILS.includes(user.email ?? '')) {
        setLoading(false);
        return;
      }

      setIsAdmin(true);

      let names: string[] = [];
      let currentProductMap: Record<string, string> = {};
      let latestDetail: ScrapedData[] = [];
      let latestUpdatedAt = '';

      const localProductMapRaw = localStorage.getItem(LOCAL_STORAGE_KEYS.productMap);
      if (localProductMapRaw) {
        try {
          const parsedMap = JSON.parse(localProductMapRaw);
          if (parsedMap && typeof parsedMap === 'object') {
            currentProductMap = parsedMap;
            strategyProductMapRef.current = parsedMap;
            setStrategyProductMap(parsedMap);
            setStrategyProductOverrideMap(parsedMap);
          }
        } catch {
          // Ignore malformed local product map
        }
      }

      const localNamesRaw = localStorage.getItem(LOCAL_STORAGE_KEYS.names);
      if (localNamesRaw) {
        try {
          names = JSON.parse(localNamesRaw);
        } catch {
          names = [];
        }
      }

      const localDetailRaw = localStorage.getItem(LOCAL_STORAGE_KEYS.detail);
      const localUpdatedAt = localStorage.getItem(LOCAL_STORAGE_KEYS.updatedAt) || '';
      const localPricesRaw = localStorage.getItem(LOCAL_STORAGE_KEYS.marketPrices);

      if (localPricesRaw) {
        try {
          const parsedPrices = JSON.parse(localPricesRaw);
          if (parsedPrices) setMarketPrices(parsedPrices);
        } catch {}
      }

      if (localDetailRaw) {
        try {
          const parsedDetail: ScrapedData[] = JSON.parse(localDetailRaw);
          latestDetail = parsedDetail;
          latestUpdatedAt = localUpdatedAt;
          applyProductMapToDetail(parsedDetail, currentProductMap);
          setLastUpdated(localUpdatedAt);
        } catch {
          // Ignore malformed local cache
        }
      }

      try {
        const cloud = await callSystemCacheApi('GET');
        const cloudNames = parseNames(cloud.strategy_list);
        const cloudProductMap = cloud.strategy_product_map;
        const cloudDetail = Array.isArray(cloud.strategy_data) ? cloud.strategy_data : [];
        const cloudUpdatedAt = typeof cloud.strategy_last_updated === 'string' ? cloud.strategy_last_updated : '';
        const cloudPrices = cloud.market_prices;

        if (cloudProductMap && Object.keys(cloudProductMap).length > 0 && Object.keys(currentProductMap).length === 0) {
          currentProductMap = cloudProductMap;
          strategyProductMapRef.current = cloudProductMap;
          setStrategyProductMap(cloudProductMap);
          setStrategyProductOverrideMap(cloudProductMap);
          localStorage.setItem(LOCAL_STORAGE_KEYS.productMap, JSON.stringify(cloudProductMap));
        }

        if (cloudNames.length > 0) {
          names = cloudNames;
          localStorage.setItem(LOCAL_STORAGE_KEYS.names, JSON.stringify(cloudNames));
        }

        if (cloudPrices) {
          setMarketPrices(cloudPrices);
          localStorage.setItem(LOCAL_STORAGE_KEYS.marketPrices, JSON.stringify(cloudPrices));
        }

        if (cloudDetail.length > 0) {
          latestDetail = cloudDetail;
          latestUpdatedAt = cloudUpdatedAt || localUpdatedAt;
          const { normalized: normalizedDetail, summary: finalSummary } = applyProductMapToDetail(
            cloudDetail,
            currentProductMap
          );
          setLastUpdated(latestUpdatedAt);

          localStorage.setItem(LOCAL_STORAGE_KEYS.detail, JSON.stringify(normalizedDetail));
          localStorage.setItem(LOCAL_STORAGE_KEYS.summary, JSON.stringify(finalSummary));
          if (cloudUpdatedAt) {
            localStorage.setItem(LOCAL_STORAGE_KEYS.updatedAt, cloudUpdatedAt);
          }
        }
      } catch (error) {
        console.error('Load cloud cache error:', error);
      }

      setStrategyNames(names);
      setLoading(false);

      // 載入共用策略對照表（適用於所有帳號，由系統管理員透過 CSV 上傳定義）
      try {
        const sharedResp = await fetch('/api/strategy-map');
        const sharedData = await sharedResp.json();
        if (sharedData.success && sharedData.data) {
          const { strategy_names: sharedNames, product_map: sharedProductMap } = sharedData.data;
          if (sharedProductMap && typeof sharedProductMap === 'object' && Object.keys(sharedProductMap).length > 0) {
            currentProductMap = sharedProductMap;
            strategyProductMapRef.current = sharedProductMap;
            setStrategyProductMap(sharedProductMap);
            setStrategyProductOverrideMap(sharedProductMap);
            localStorage.setItem(LOCAL_STORAGE_KEYS.productMap, JSON.stringify(sharedProductMap));

            // 載入共用對照表後，立即重算目前已顯示的明細與總計，確保即使爬蟲尚未完成也呈現正確商品
            if (latestDetail.length > 0) {
              const { normalized, summary } = applyProductMapToDetail(latestDetail, sharedProductMap);
              localStorage.setItem(LOCAL_STORAGE_KEYS.detail, JSON.stringify(normalized));
              localStorage.setItem(LOCAL_STORAGE_KEYS.summary, JSON.stringify(summary));
            }
          }
          // 若共用策略名稱存在，優先使用共用名稱（取代個人雲端名單）
          if (sharedNames && Array.isArray(sharedNames) && sharedNames.length > 0) {
            names = sharedNames;
            setStrategyNames(sharedNames);
            localStorage.setItem(LOCAL_STORAGE_KEYS.names, JSON.stringify(sharedNames));
          }
        }
      } catch (err) {
        console.error('Load shared strategy map error:', err);
      }

      if (names.length > 0) {
        fetchData(names, { silent: false, productMap: currentProductMap });
      }
    }

    init();
  }, []);

  useEffect(() => {
    if (strategyNames.length === 0) return;

    const interval = setInterval(() => {
      fetchData(strategyNames, { silent: true, productMap: strategyProductMapRef.current });
    }, 5 * 60 * 1000);

    return () => clearInterval(interval);
  }, [strategyNames]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadError(null);
    const reader = new FileReader();
    reader.onload = async (event) => {
      const buffer = event.target?.result;
      if (!(buffer instanceof ArrayBuffer)) {
        setUploadError('無法讀取 CSV 檔案內容');
        return;
      }

      const content = decodeCsvArrayBuffer(buffer);
      const { displayNames, productMap } = parseStrategyCsvText(content);

      if (displayNames.length === 0) {
        setUploadError('CSV 檔案中找不到有效的策略名稱（格式：第一欄為策略名稱，第二欄為策略商品）');
        return;
      }

      setStrategyNames(displayNames);
      localStorage.setItem(LOCAL_STORAGE_KEYS.names, JSON.stringify(displayNames));
      strategyProductMapRef.current = productMap;
      setStrategyProductMap(productMap);
      setStrategyProductOverrideMap(productMap);
      localStorage.setItem(LOCAL_STORAGE_KEYS.productMap, JSON.stringify(productMap));

      // 若畫面上已有資料，立即依新的 CSV 對照表更新現有名稱與總計（不等爬蟲完成）
      if (detailData.length > 0) {
        const nameSet = new Set(displayNames.map((n) => n.trim().toUpperCase()));
        const filteredDetail = detailData.filter((item) => nameSet.has(item.strategyName.trim().toUpperCase()));
        if (filteredDetail.length > 0) {
          applyProductMapToDetail(filteredDetail, productMap);
        }
      }

      // 先保存名單與共用對照表到雲端，確保跨裝置與所有帳號皆可看到
      await syncToCloud({
        strategy_list: displayNames.join(','),
        strategy_product_map: productMap,
      });

      try {
        const { data: session } = await supabase.auth.getSession();
        const resp = await fetch('/api/strategy-map', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${session?.session?.access_token ?? ''}`,
          },
          body: JSON.stringify({
            strategy_names: displayNames,
            product_map: productMap,
          }),
        });
        const saveResult = await resp.json();
        if (!resp.ok || !saveResult.success) {
          console.error('Save shared strategy map failed:', saveResult);
          setUploadError(`共用對照表雲端保存失敗：${saveResult.error || resp.statusText}（本機仍已套用）`);
        }
      } catch (err) {
        console.error('Save shared strategy map error:', err);
        setUploadError('共用對照表雲端保存失敗，本機仍已套用');
      }

      await fetchData(displayNames, { productMap, force: true });
    };

    reader.readAsArrayBuffer(file);
    e.target.value = '';
  };

  if (loading) {
    return (
      <div className="auth-container">
        <Loader2 className="animate-spin" />
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <main>
        <Navbar forceActive="system" />
        <div className="container flex items-center justify-center" style={{ minHeight: '80vh' }}>
          <div className="card text-center flex-col items-center gap-4">
            <AlertCircle size={48} color="var(--error)" />
            <h2 style={{ marginTop: '1rem' }}>權限不足</h2>
            <p>本功能僅系統管理員可以使用。</p>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main>
      <Navbar forceActive="system" />
      <div className="container" style={{ paddingTop: '2.5rem', paddingBottom: '5rem' }}>
        <header className="flex justify-between items-center" style={{ marginBottom: '2.5rem' }}>
          <div>
            <h1 className="animate-fade">系統管理與部位分析</h1>
            <div className="flex items-center gap-4 animate-fade" style={{ animationDelay: '0.1s' }}>
              <p>自動爬取策略部位狀態並進行彙總統計</p>
              {lastUpdated && (
                <span
                  style={{
                    fontSize: '0.8rem',
                    color: 'var(--text-muted)',
                    background: 'var(--glass)',
                    padding: '2px 8px',
                    borderRadius: '4px',
                  }}
                >
                  最後更新: {lastUpdated} (每 5 分鐘自動刷新)
                </span>
              )}
            </div>
          </div>
          <div className="flex gap-4 items-center">
            {syncStatus !== 'idle' && (
              <div
                className="flex items-center gap-1"
                style={{
                  fontSize: '0.8rem',
                  color:
                    syncStatus === 'synced'
                      ? 'var(--accent-secondary)'
                      : syncStatus === 'error'
                        ? 'var(--error)'
                        : 'var(--text-muted)',
                }}
              >
                {syncStatus === 'syncing' ? <Loader2 className="animate-spin" size={14} /> : <Shield size={14} />}
                {syncStatus === 'synced' ? '雲端已同步' : syncStatus === 'error' ? '同步失敗' : '同步中...'}
              </div>
            )}
            <label className="btn flex items-center gap-2" style={{ cursor: 'pointer' }}>
              {uploading ? <Loader2 className="animate-spin" size={18} /> : <Upload size={18} />}
              {uploading ? '爬取中...' : '上傳名單 (.csv)'}
              <input type="file" accept=".csv" onChange={handleFileUpload} style={{ display: 'none' }} disabled={uploading} />
            </label>
          </div>
        </header>

        {uploadError && (
          <div
            className="card flex items-center gap-2"
            style={{
              marginBottom: '1.5rem',
              borderColor: 'var(--error)',
              color: 'var(--error)',
              padding: '0.85rem 1.25rem',
            }}
          >
            <AlertCircle size={18} />
            <span>{uploadError}</span>
          </div>
        )}

        {detailData.length > 0 && (
          <div className="flex flex-col gap-8 animate-fade">
            <div className="card">
              <div className="flex justify-between items-center" style={{ marginBottom: '1rem' }}>
                <h3 style={{ margin: 0, color: 'var(--accent)' }}>策略商品部位總計</h3>
                <span style={{ fontSize: '0.8rem', color: 'var(--text-muted)' }}>
                  * 平均訊號價依各策略之非零持倉口數計算簡單平均
                </span>
              </div>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', minWidth: '500px', borderCollapse: 'collapse', textAlign: 'left' }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--panel-border)' }}>
                      <th style={{ padding: '12px', color: 'var(--text-muted)' }}>策略商品</th>
                      <th style={{ padding: '12px', color: 'var(--text-muted)' }}>合計部位</th>
                      <th style={{ padding: '12px', color: 'var(--text-muted)' }}>平均訊號價</th>
                      <th style={{ padding: '12px', color: 'var(--text-muted)' }}>現價</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summaryData.map((row, idx) => {
                      const currentPrice = getCurrentMarketPrice(row.product, marketPrices);
                      return (
                        <tr key={idx} style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                          <td style={{ padding: '12px', fontWeight: 500 }}>{row.product}</td>
                          <td
                            style={{
                              padding: '12px',
                              fontWeight: 700,
                              fontFamily: 'var(--font-mono)',
                              color:
                                row.totalPosition > 0
                                  ? 'var(--accent-secondary)'
                                  : row.totalPosition < 0
                                    ? 'var(--error)'
                                    : 'var(--foreground)',
                            }}
                          >
                            {row.totalPosition > 0 ? `+${row.totalPosition}` : row.totalPosition} 口
                          </td>
                          <td
                            style={{
                              padding: '12px',
                              fontWeight: 700,
                              fontFamily: 'var(--font-mono)',
                              color: row.avgPrice !== null ? 'var(--accent)' : 'var(--text-muted)',
                            }}
                          >
                            {row.avgPrice !== null
                              ? row.avgPrice.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 2 })
                              : '—'}
                          </td>
                          <td
                            style={{
                              padding: '12px',
                              fontWeight: 700,
                              fontFamily: 'var(--font-mono)',
                              color: currentPrice !== null ? 'var(--accent-secondary)' : 'var(--text-muted)',
                            }}
                          >
                            {currentPrice !== null
                              ? currentPrice.toLocaleString(undefined, { minimumFractionDigits: row.product.includes('富台') ? 2 : 0, maximumFractionDigits: 2 })
                              : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="card">
              <h3 style={{ marginBottom: '1rem' }}>部位明細資料</h3>
              <div style={{ overflowX: 'auto' }}>
                <table
                  style={{ width: '100%', minWidth: '600px', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.9rem' }}
                >
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--panel-border)' }}>
                      <th style={{ padding: '12px', color: 'var(--text-muted)' }}>策略名稱</th>
                      <th style={{ padding: '12px', color: 'var(--text-muted)' }}>策略商品</th>
                      <th style={{ padding: '12px', color: 'var(--text-muted)' }}>目前部位</th>
                      <th style={{ padding: '12px', color: 'var(--text-muted)' }}>訊號價格</th>
                      <th style={{ padding: '12px', color: 'var(--text-muted)' }}>觸發時間</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detailData.map((row, idx) => (
                      <tr key={idx} style={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                        <td style={{ padding: '12px', fontWeight: 600, color: 'var(--accent)' }}>{row.strategyName}</td>
                        <td style={{ padding: '12px' }}>{getStrategyProduct(row.strategyName, row.product, strategyProductMap)}</td>
                        <td
                          style={{
                            padding: '12px',
                            fontWeight: 600,
                            color: row.position > 0 ? 'var(--accent-secondary)' : row.position < 0 ? 'var(--error)' : 'var(--foreground)',
                          }}
                        >
                          {row.position}
                        </td>
                        <td style={{ padding: '12px' }}>{row.price}</td>
                        <td style={{ padding: '12px', color: 'var(--text-muted)' }}>{row.triggerTime}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
