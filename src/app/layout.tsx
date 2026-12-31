import type { Metadata } from "next";
import "./globals.css";
import "./pilot.css";

export const metadata: Metadata = { title: "OPC Pilot · 一人公司工作台", description: "管理客户、报价、交付、项目和收支。" };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="zh-CN"><body>{children}</body></html>;
}
