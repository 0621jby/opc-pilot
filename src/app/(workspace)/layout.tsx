import { requirePageUser } from "@/modules/auth/session.server";
import { AppShell } from "@/components/app-shell";
export default async function WorkspaceLayout({ children }: { children: React.ReactNode }) {
  const user = await requirePageUser();
  return <AppShell name={user.name}>{children}</AppShell>;
}
