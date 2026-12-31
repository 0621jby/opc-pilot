export function GET() {
  return Response.json({ status: "ok", service: "opc-pilot" }, {
    headers: { "Cache-Control": "no-store" },
  });
}
