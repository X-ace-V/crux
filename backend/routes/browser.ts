// routes/browser.ts
// REST API endpoints for browser control status and management

import type { FastifyRequest, FastifyReply } from 'fastify';
import { browserService } from '../services/browserControl.js';
import { getConnector, markConnectorConnected, disconnectConnector } from '../services/connectors.js';

/**
 * GET /api/browser/status
 * Get browser extension connection status
 */
export const getBrowserStatusRoute = async (
  request: FastifyRequest,
  reply: FastifyReply
) => {
  const status = browserService.getStatus();
  const connector = getConnector('browser');

  return reply.send({
    connected: status.connected,
    tabCount: status.tabCount,
    port: status.port,
    connector: connector || {
      id: 'browser',
      name: 'Browser Control',
      connected: status.connected,
    },
  });
};

/**
 * GET /api/browser/tabs
 * List all open browser tabs
 */
export const getBrowserTabsRoute = async (
  request: FastifyRequest,
  reply: FastifyReply
) => {
  if (!browserService.isConnected()) {
    return reply.status(503).send({
      error: 'Browser extension not connected',
      message: 'Please install and enable the Crux Browser Agent extension',
    });
  }

  try {
    const tabs = await browserService.listTabs();
    return reply.send({ tabs });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    return reply.status(500).send({ error: message });
  }
};

/**
 * POST /api/browser/connect
 * Mark browser as connected (called when extension connects)
 */
export const connectBrowserRoute = async (
  request: FastifyRequest,
  reply: FastifyReply
) => {
  markConnectorConnected('browser');
  return reply.send({ success: true, message: 'Browser connector marked as connected' });
};

/**
 * POST /api/browser/disconnect
 * Disconnect browser (mark as disconnected)
 */
export const disconnectBrowserRoute = async (
  request: FastifyRequest,
  reply: FastifyReply
) => {
  disconnectConnector('browser');
  return reply.send({ success: true, message: 'Browser connector disconnected' });
};

/**
 * POST /api/browser/navigate
 * Navigate to a URL (direct API call, mainly for testing)
 */
export const navigateBrowserRoute = async (
  request: FastifyRequest<{ Body: { url: string; tabId?: number } }>,
  reply: FastifyReply
) => {
  if (!browserService.isConnected()) {
    return reply.status(503).send({ error: 'Browser extension not connected' });
  }

  const { url, tabId } = request.body;

  if (!url) {
    return reply.status(400).send({ error: 'URL is required' });
  }

  try {
    await browserService.navigate(url, tabId);
    return reply.send({ success: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    return reply.status(500).send({ error: message });
  }
};

/**
 * POST /api/browser/screenshot
 * Take a screenshot (direct API call, mainly for testing)
 */
export const screenshotBrowserRoute = async (
  request: FastifyRequest<{ Body: { tabId?: number; fullPage?: boolean } }>,
  reply: FastifyReply
) => {
  if (!browserService.isConnected()) {
    return reply.status(503).send({ error: 'Browser extension not connected' });
  }

  const { tabId, fullPage } = request.body || {};

  try {
    const image = await browserService.screenshot(tabId, fullPage);
    return reply.send({ success: true, image });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    return reply.status(500).send({ error: message });
  }
};

/**
 * POST /api/browser/command
 * Execute a browser command (used by OpenCode plugin)
 */
export const browserCommandRoute = async (
  request: FastifyRequest<{ Body: { action: string; params?: Record<string, any> } }>,
  reply: FastifyReply
) => {
  if (!browserService.isConnected()) {
    return reply.status(503).send({
      error: 'Browser extension not connected',
      message: 'Please install and enable the Crux Browser Agent extension'
    });
  }

  const { action, params = {} } = request.body;

  if (!action) {
    return reply.status(400).send({ error: 'Action is required' });
  }

  try {
    let result: any;

    switch (action) {
      case 'getTabs':
        result = { tabs: await browserService.listTabs() };
        break;
      case 'createTab':
        result = { tabId: await browserService.createTab(params.url) };
        break;
      case 'closeTab':
        await browserService.closeTab(params.tabId);
        result = { success: true };
        break;
      case 'switchTab':
        await browserService.switchToTab(params.tabId);
        result = { success: true };
        break;
      case 'navigate':
        await browserService.navigate(params.url, params.tabId);
        result = { success: true };
        break;
      case 'goBack':
        await browserService.goBack(params.tabId);
        result = { success: true };
        break;
      case 'goForward':
        await browserService.goForward(params.tabId);
        result = { success: true };
        break;
      case 'reload':
        await browserService.reload(params.tabId);
        result = { success: true };
        break;
      case 'click':
        await browserService.click(params.selector, params.tabId);
        result = { success: true };
        break;
      case 'clickAtPosition':
        await browserService.clickAtPosition(params.x, params.y, params.tabId);
        result = { success: true };
        break;
      case 'type':
        await browserService.type(params.text, params.tabId);
        result = { success: true };
        break;
      case 'fill':
        await browserService.fill(params.selector, params.value, params.tabId);
        result = { success: true };
        break;
      case 'select':
        await browserService.select(params.selector, params.value, params.tabId);
        result = { success: true };
        break;
      case 'scroll':
        await browserService.scroll(params.direction, params.amount, params.tabId);
        result = { success: true };
        break;
      case 'hover':
        await browserService.hover(params.selector, params.tabId);
        result = { success: true };
        break;
      case 'pressKey':
        await browserService.pressKey(params.key, params.tabId);
        result = { success: true };
        break;
      case 'getPageContent':
        result = { content: await browserService.getPageContent(params.tabId) };
        break;
      case 'getPageHTML':
        result = { html: await browserService.getPageHTML(params.tabId) };
        break;
      case 'getPageURL':
        result = { url: await browserService.getPageURL(params.tabId) };
        break;
      case 'getPageTitle':
        result = { title: await browserService.getPageTitle(params.tabId) };
        break;
      case 'screenshot':
        result = { image: await browserService.screenshot(params.tabId, params.fullPage) };
        break;
      case 'getElementText':
        result = { text: await browserService.getElementText(params.selector, params.tabId) };
        break;
      case 'getElementAttribute':
        result = { value: await browserService.getElementAttribute(params.selector, params.attribute, params.tabId) };
        break;
      case 'elementExists':
        result = { exists: await browserService.elementExists(params.selector, params.tabId) };
        break;
      case 'evaluate':
        result = { result: await browserService.evaluate(params.script, params.tabId) };
        break;
      case 'waitForSelector':
        result = { found: await browserService.waitForSelector(params.selector, params.timeout, params.tabId) };
        break;
      case 'waitForNavigation':
        await browserService.waitForNavigation(params.tabId);
        result = { success: true };
        break;
      case 'getLinks':
        result = { links: await browserService.getLinks(params.tabId) };
        break;
      case 'getFormInputs':
        result = { inputs: await browserService.getFormInputs(params.tabId) };
        break;
      case 'getInteractiveElements':
        result = { elements: await browserService.getInteractiveElements(params.tabId) };
        break;
      case 'clickByIndex':
        result = await browserService.clickByIndex(params.index, params.tabId);
        break;
      default:
        return reply.status(400).send({ error: `Unknown action: ${action}` });
    }

    return reply.send(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    return reply.status(500).send({ error: message });
  }
};
