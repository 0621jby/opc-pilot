"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  LayoutDashboard, CalendarDays, UsersRound, BriefcaseBusiness, Wallet, Folders, History, Bot,
  ClipboardCheck, ListTodo, Terminal, Activity, LogOut, Menu, X, Search, CircleUserRound,
  RefreshCw, FileCheck2, ArrowUpRight, RotateCcw, Building2, CalendarCheck2,
} from "lucide-react";
import { authClient } from "@/modules/auth/client";
import { Brand } from "./identity";
import { route, views, type Destination, type View } from "./operations/navigation";

const groups = [
  [{ view: "home", icon: LayoutDashboard }, { view: "agenda", icon: CalendarDays }],
  [{ view: "clients", icon: UsersRound }, { view: "sales", icon: BriefcaseBusiness },
    { view: "delivery", icon: FileCheck2 }, { view: "money", icon: Wallet }, { view: "journal", icon: History }],
] as const;
const projects = [
  { href: "/projects", label: "研发项目", icon: Folders }, { href: "/tasks", label: "任务中心", icon: ListTodo },
  { href: "/approvals", label: "审批中心", icon: ClipboardCheck }, { href: "/team", label: "AI 员工", icon: Bot },
  { href: "/factory", label: "AI 软件工厂", icon: Terminal },
];
type FrameProps = {
  name: string; children: ReactNode; active?: View; demo?: boolean; count?: number; approvals?: number;
  go?: (destination: Destination) => void; search?: () => void; refresh?: () => void; refreshing?: boolean;
  reset?: () => void; hidden?: boolean;
};
export function Frame({ name, children, active, demo, count, approvals, go, search, refresh, refreshing, reset, hidden }: FrameProps) {
  const path = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const menu = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const root = demo ? "/demo" : "/dashboard";
  const current = active === "client" ? "clients" : active === "report" && !demo ? "home" : active;

  useEffect(() => {
    if (!open) return;
    const closeNav = () => { setOpen(false); menu.current?.focus(); };
    const handle = (e: KeyboardEvent) => { if (e.key === "Escape") closeNav(); };
    const media = matchMedia("(min-width: 961px)");
    document.addEventListener("keydown", handle);
    media.addEventListener("change", closeNav);
    close.current?.focus();
    return () => {
      document.removeEventListener("keydown", handle);
      media.removeEventListener("change", closeNav);
    };
  }, [open]);

  async function signOut() {
    setBusy(true); setError("");
    try {
      const result = await authClient.signOut();
      if (result.error) { setError("退出失败，请重试。"); return; }
      // Drop the client router cache, including the previous owner's private portfolio.
      window.location.replace("/login");
    } catch { setError("退出失败，请重试。"); } finally { setBusy(false); }
  }
  const nav = (location: Destination) => ({
    href: route(root, location),
    onClick: (e: React.MouseEvent<HTMLAnchorElement>) => {
      setOpen(false);
      if (go && !(e.altKey || e.metaKey || e.ctrlKey || e.shiftKey)) { e.preventDefault(); go(location); }
    },
  });
  return <div className="pilot-frame" data-menu={open ? "open" : "closed"}>
    <a href="#content" className="pilot-skip">跳转到主要内容</a>
    {open && <button tabIndex={-1} aria-label="关闭导航遮罩" className="pilot-cover" onClick={() => setOpen(false)}/>}
    <aside className="pilot-side" id="sidebar" aria-label="工作区导航">
      <div className="pilot-brand"><a {...nav({ view: "home" })}><Brand /></a>
        <button ref={close} className="op-icon mobile-toggle" aria-label="关闭导航" onClick={() => setOpen(false)}><X size={20}/></button>
      </div>
      <nav aria-label="主导航" className="pilot-links">
        {groups.map((group, index) => <div key={index}>
          {index === 1 && <h2>经营</h2>}
          {group.map(({ view, icon: Icon }) => <a {...nav({ view })} key={view} aria-current={current === view ? "page" : undefined}>
            <Icon size={18}/>{views[view]}{view === "agenda" && !!count && <span className="nav-count">{count}</span>}
          </a>)}
        </div>)}
        {!demo && <div><h2>AI 工作区</h2>
          {projects.map(({ href, icon: Icon, label }) => <Link href={href} key={href} onClick={() => setOpen(false)} aria-current={path.startsWith(href) ? "page" : undefined}>
            <Icon size={18}/>{label}{href === "/approvals" && !!approvals && <span className="nav-count">{approvals}</span>}
          </Link>)}
        </div>}
        {demo && <div><h2>分析</h2><a {...nav({ view: "report" })} aria-current={active === "report" ? "page" : undefined}><CalendarCheck2 size={18}/>经营简报</a></div>}
      </nav>
      <div className="pilot-side-end">
        {demo ? <>
          <button className="pilot-meta" onClick={() => { setOpen(false); reset?.(); }}><RotateCcw size={16}/>重置示例</button>
          <Link className="pilot-meta" href="/login"><LogOut size={16}/>退出示例</Link>
        </> : <Link onClick={() => setOpen(false)} className="pilot-meta" href="/system" aria-current={path === "/system" ? "page" : undefined}><Activity size={17}/>环境状态</Link>}
        <div className="pilot-person"><span>{name.trim().slice(0, 1) || <CircleUserRound size={17}/>}</span>
          <b title={name}>{name}</b>
          {demo ? <Link className="op-icon" href="/register" aria-label="创建账号"><ArrowUpRight size={17}/></Link> :
            <button type="button" className="op-icon" title="退出登录" aria-label="退出登录" disabled={busy} onClick={signOut}><LogOut size={17}/></button>}
        </div>
        {error && <p className="op-error" role="alert">{error}</p>}
      </div>
    </aside>
    <div className="pilot-body" inert={open}>
      <header className="pilot-bar">
        <button ref={menu} className="op-icon mobile-toggle" aria-label="展开导航" aria-controls="sidebar" aria-expanded={open} onClick={() => setOpen(true)}><Menu size={20}/></button>
        <div className="pilot-breadcrumb">
          <Building2 size={17}/><span>{demo ? "一隅工作室" : "我的工作区"}</span>
          {demo && <span className="sample-flag" title="仅保存在当前标签页">示例数据</span>}
          {!active && <><span className="pilot-slash">/</span><span>{projects.find((p) => path.startsWith(p.href))?.label ?? "环境状态"}</span></>}
        </div>
        <div className="pilot-tools">
          {search ? <button className="pilot-search" aria-label="搜索客户与业务" onClick={search}><Search size={16}/><span>搜索客户与业务</span><kbd>Ctrl K</kbd></button> :
            <button className="pilot-search" aria-label="搜索客户与业务" onClick={() => router.push("/dashboard?tab=search")}><Search size={16}/><span>搜索客户与业务</span></button>}
          {refresh && <button className="op-icon" onClick={refresh} aria-label="刷新数据" title="刷新数据" disabled={refreshing}><RefreshCw size={16} className={refreshing ? "animate-spin" : ""}/></button>}
          {demo && <Link href="/register" className="op-btn primary small">创建账号 <ArrowUpRight size={15}/></Link>}
          {!demo && <Link href="/approvals" className="op-icon" aria-label={approvals ? approvals + " 项待审批" : "查看待审批"} title="查看待审批"><ClipboardCheck size={18}/>{!!approvals && <i/>}</Link>}
        </div>
      </header>
      <main id="content" tabIndex={-1} className={active ? "pilot-main" : "pilot-main project-pages"} aria-busy={hidden}>{children}</main>
    </div>
  </div>;
}

export function AppShell({ name, children }: { name: string; children: ReactNode }) {
  const path = usePathname();
  if (path === "/dashboard") return children;
  return <Frame name={name}>{children}</Frame>;
}
