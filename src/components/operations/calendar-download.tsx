"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { CalendarArrowDown, Download } from "lucide-react";
import { agendaCalendar } from "@/modules/operations/calendar";
import type { ActionItem } from "@/modules/operations/report";
import { Dialog } from "./common";
import { useDesk } from "./context";
import { downloadFile } from "./downloads";

export function CalendarDownload({ items }: { items: ActionItem[] }) {
  const { book, sample } = useDesk();
  const [show, setShow] = useState(false);
  const [titles, setTitles] = useState(false);
  const close = () => { setShow(false); setTitles(false); };
  const download = () => {
    const body = agendaCalendar(items, titles, !!sample);
    downloadFile(new Blob([body], { type: "text/calendar;charset=utf-8" }),
      (sample ? "示例-" : "") + "OPC-Pilot-待办-" + book.today + ".ics");
    close();
  };
  return <>
    <button className="op-btn" disabled={!items.length} onClick={() => setShow(true)}><CalendarArrowDown size={16}/>导出日历</button>
    {show && createPortal(<Dialog title="导出待办日历" close={close}>
      <div className="op-dialog-body op-calendar-download">
        <p>导出当前筛选的全部 <b>{items.length} 项</b>，包括其他分页。每项生成一个全天日程。</p>
        <label className="op-confirm"><input type="checkbox" checked={titles} onChange={(e) => setTitles(e.target.checked)}/>写入业务名称和待办标题</label>
        <p className="op-hint">{titles ? "标题可能包含客户信息，请确认日历的共享范围。" : "默认只显示待办类型和日期，方便导入共享日历。"}</p>
        <p className="op-hint">仅下载到本机。导入后不会自动同步改期或完成状态，重复导入可能生成重复日程。</p>
      </div>
      <div className="op-dialog-foot"><button className="op-btn" onClick={close}>取消</button>
        <button className="op-btn primary" onClick={download}><Download size={16}/>下载 .ics</button></div>
    </Dialog>, document.body)}
  </>;
}
