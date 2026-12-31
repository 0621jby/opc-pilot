import { connection } from "next/server";
import { Desk } from "@/components/operations/desk";
import { businessDay } from "@/modules/operations/values";

export const metadata = { title: "示例工作台 · OPC Pilot", robots: { index: false } };

export default async function DemoPage() {
  await connection();
  return <Desk name="示例用户" day={businessDay()}/>;
}
