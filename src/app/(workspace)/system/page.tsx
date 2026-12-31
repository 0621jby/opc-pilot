import { EnvironmentStatus } from "@/components/environment-status";
import { requirePageUser } from "@/modules/auth/session.server";

export default async function System() {
  await requirePageUser();
  return <><div className="page-heading"><p className="eyebrow">SYSTEM STATUS</p><h1>环境状态</h1><p>服务状态来自本次健康检查。</p></div><EnvironmentStatus /></>;
}
