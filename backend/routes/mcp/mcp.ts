// routes/mcp/mcp.ts
// Barrel re-export — all MCP route handlers grouped by concern in separate modules.

export { getAvailableMCPsRoute, getAllMCPsRoute, getMCPStatusRoute } from './connectorStatus.js';
export { connectMCPRoute, disconnectMCPRoute } from './connectorLifecycle.js';
export { mcpOAuthStartRoute, mcpOAuthCallbackRoute, opencodeOAuthCallbackRoute } from './oauthFlows.js';
export { addCustomMCPRoute, getCustomMCPsRoute, updateCustomMCPRoute, deleteCustomMCPRoute } from './customConnectors.js';
export { mcpImageProxyRoute } from './imageProxy.js';
export { remotionCompileRoute } from './remotionCompile.js';
export { chromeBridgeHealthRoute, registerChromeMcpProxy } from './chromeBridgeProxy.js';
export { registerRemoteMcpProxy } from './remoteMcpProxy.js';
export {
  getGoogleByokStatusRoute,
  saveGoogleByokRoute,
  clearGoogleByokRoute,
  recheckGoogleCapabilitiesRoute,
  googleOauthStartRoute,
} from './googleByok.js';
