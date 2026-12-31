import { redirect } from "next/navigation";
import { getPageUser } from "@/modules/auth/session.server";
import { AuthPage } from "@/components/auth-page";
export default async function Login() {
  if (await getPageUser()) redirect("/dashboard");
  return <AuthPage mode="login" />;
}
