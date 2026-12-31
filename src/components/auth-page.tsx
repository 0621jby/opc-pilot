import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { AuthForm } from "./auth-form";
import { Brand, Harbor } from "./identity";

export function AuthPage({ mode }: { mode: "login" | "register" }) {
  return <main className="pilot-auth">
    <div className="pilot-auth-side">
      <header><Brand /></header>
      <section>
        <h1>{mode === "login" ? "欢迎回来" : "创建工作区"}</h1>
        <p>{mode === "login" ? "登录你的一人公司工作台" : "使用邮箱创建你的个人经营账号"}</p>
        <AuthForm mode={mode} />
        <div className="pilot-divider"><span>或</span></div>
        <Link className="pilot-try" href="/demo">免登录体验示例工作台 <ArrowUpRight size={16}/></Link>
      </section>
      <footer>客户与收支数据仅对当前账号可见</footer>
    </div>
    <aside aria-hidden="true"><Harbor /></aside>
  </main>;
}
