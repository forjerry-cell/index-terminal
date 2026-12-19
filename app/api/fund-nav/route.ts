import { NextResponse } from 'next/server';

// 共同基金淨值對照：後端預留（2026-12-19 改版決議，Chiang 指示前端不顯示）。
// 未來啟用時：讀取 fund_nav_history（見 sql/add_fund_nav_reserve.sql），
// 依 fund_id / index_id 回傳淨值序列與指數對照。現階段一律回 501，不對外提供資料。
export async function GET() {
  return NextResponse.json(
    { enabled: false, message: '共同基金淨值對照尚未啟用（後端預留）' },
    { status: 501 }
  );
}
