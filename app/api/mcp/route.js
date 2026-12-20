import { handleMcpRequest } from "../../../lib/mcp/http-handler.js";

export async function POST(request) {
  return handleMcpRequest(request);
}
