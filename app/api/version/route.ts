import { NextResponse } from 'next/server';

// 部署版本（2026-12-19）：前端 VersionGuard 比對，偵測 iOS Safari BFCache/舊分頁殘留舊 JS 時強制重載。
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const version = process.env.VERCEL_GIT_COMMIT_SHA || process.env.VERCEL_DEPLOYMENT_ID || 'dev';
  return NextResponse.json({ version }, { headers: { 'Cache-Control': 'no-store' } });
}
