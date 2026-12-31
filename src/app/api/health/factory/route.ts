import { apiContext } from "@/modules/auth/api-context.server";
import { handleApi, json } from "@/lib/http";
import { getCodexSetup, workbenchConfig } from "@/modules/software-factory/setup";

export async function GET(request: Request) {
  return handleApi(async () => {
    await apiContext(request);
    const { config, unavailable } = workbenchConfig();
    return json({ status: unavailable ? "config_error" : await getCodexSetup(config) });
  });
}
