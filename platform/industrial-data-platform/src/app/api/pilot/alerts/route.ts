import { isFoundationError } from "@/foundation/canonical";
import { alertBroker } from "@/pilot/alert-broker";
import { authenticatePilotRequest } from "@/pilot/auth";
import { loadPilotConfig } from "@/pilot/config";
import { PILOT_READ_HEADERS } from "@/pilot/read-policy";
import { readPilotRequest } from "@/pilot/request-json";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
    try {
        const config = loadPilotConfig(), principal = await authenticatePilotRequest(request, config.oidc, []);
        return Response.json(await alertBroker(config, principal, await readPilotRequest(request, 16 * 1024)), { headers: PILOT_READ_HEADERS });
    }
    catch (error) {
        return Response.json({ error: isFoundationError(error) ? error.code : "alert-unavailable", message: isFoundationError(error) ? error.message : "The alert boundary is unavailable; delivery may remain UNKNOWN." }, { status: isFoundationError(error) ? error.http : 500, headers: PILOT_READ_HEADERS });
    }
}
