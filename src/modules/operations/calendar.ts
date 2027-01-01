import { taskNames, type ActionItem } from "./report";
import { offset } from "./values";

// An offline RFC 5545 snapshot. Never include notes, amounts, contacts,
// server URLs, alarms, attendees or instructions for sending invitations.
const encoder = new TextEncoder();
function text(value: string) {
  return value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/[\\;,]/g, "\\$&");
}
function fold(line: string) {
  if (encoder.encode(line).length <= 75) return line;
  let bytes = 0, result = "";
  for (const char of line) {
    const length = encoder.encode(char).length;
    if (bytes + length > 75) { result += "\r\n "; bytes = 1; }
    result += char;
    bytes += length;
  }
  return result;
}
const date = (day: string) => day.replaceAll("-", "");
export function agendaCalendar(items: ActionItem[], withTitles: boolean, sample: boolean, now = new Date()) {
  const stamp = now.toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//OPC Pilot//Agenda//ZH", "CALSCALE:GREGORIAN"];
  for (const item of items) {
    const title = (sample ? "示例 · " : "") + taskNames[item.kind] +
      (withTitles ? " · " + item.deal.title + " · " + item.title : " · OPC Pilot");
    lines.push(
      "BEGIN:VEVENT", "UID:" + (sample ? "sample-" : "") + text(item.key) + "@opc-pilot.invalid",
      "DTSTAMP:" + stamp, "SEQUENCE:" + item.deal.version,
      "DTSTART;VALUE=DATE:" + date(item.date), "DTEND;VALUE=DATE:" + date(offset(item.date, 1)),
      "CLASS:PRIVATE", "TRANSP:TRANSPARENT", "SUMMARY:" + text(title), "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}
