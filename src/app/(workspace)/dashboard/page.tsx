import { Desk } from "@/components/operations/desk";
import { getDatabase } from "@/lib/db.server";
import { requirePageUser } from "@/modules/auth/session.server";
import { readPortfolio } from "@/modules/operations/queries";

export default async function DashboardPage() {
  const user = await requirePageUser();
  return <Desk name={user.name} initial={await readPortfolio(getDatabase(), user.id)}/>;
}
