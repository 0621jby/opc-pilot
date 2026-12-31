"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Eye, EyeOff, LoaderCircle } from "lucide-react";
import { authClient } from "@/modules/auth/client";
import { Button } from "./ui/button";

export function AuthForm({ mode }: { mode: "login" | "register" }) {
  const router = useRouter();
  const register = mode === "register";
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError(""); setBusy(true);
    const form = new FormData(event.currentTarget);
    const credentials = { email: String(form.get("email")).trim().toLowerCase(), password: String(form.get("password")) };
    try {
      const result = register
        ? await authClient.signUp.email({ ...credentials, name: String(form.get("name")).trim() })
        : await authClient.signIn.email(credentials);
      if (result.error) {
        setError(result.error.status === 429 ? "操作过于频繁，请稍后再试。" : register ? "注册失败，请检查输入或尝试登录已有账号。" : "登录失败，请检查邮箱和密码。");
        return;
      }
      router.replace("/dashboard"); router.refresh();
    } catch { setError("暂时无法连接服务，请稍后重试。"); }
    finally { setBusy(false); }
  }

  return <form method="post" onSubmit={submit} className="space-y-5">
    {register && <div><label className="field-label" htmlFor="name">你的称呼</label><input className="field" id="name" name="name" autoComplete="name" required maxLength={80} placeholder="例如：小林" /></div>}
    <div><label className="field-label" htmlFor="email">邮箱</label><input className="field" id="email" name="email" type="email" autoComplete="email" required maxLength={254} placeholder="you@example.com" /></div>
    <div><label className="field-label" htmlFor="password">密码</label><div className="pilot-password">
      <input className="field" id="password" name="password" type={visible ? "text" : "password"} autoComplete={register ? "new-password" : "current-password"} required minLength={register ? 12 : 1} maxLength={128} placeholder={register ? "至少 12 个字符" : "输入你的密码"} />
      <button type="button" aria-label={visible ? "隐藏密码" : "显示密码"} onClick={() => setVisible(!visible)}>{visible ? <EyeOff size={18}/> : <Eye size={18}/>}</button>
    </div></div>
    {error && <p role="alert" className="error-box">{error}</p>}
    <Button className="w-full py-3" disabled={busy}>{busy ? <LoaderCircle size={17} className="animate-spin" /> : <ArrowRight size={17} />}{busy ? "正在处理…" : register ? "创建账号" : "登录工作台"}</Button>
    <p className="pt-2 text-center text-sm text-slate-400">{register ? "已经有账号？" : "第一次使用？"} <Link className="text-blue-300 hover:text-blue-200" href={register ? "/login" : "/register"}>{register ? "去登录" : "创建账号"}</Link></p>
  </form>;
}
