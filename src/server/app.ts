import { fileURLToPath } from 'node:url';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import cors from 'cors';
import express, { type ErrorRequestHandler, type Express, type Response } from 'express';
import { ZodError } from 'zod';
import { CoinGeckoClient } from '../clients/coingecko.js';
import { HttpError } from '../clients/http.js';
import { SolanaRpcVerifier } from '../clients/solana-rpc.js';
import { loadConfig, type AppConfig } from '../config/env.js';
import { analyzeSolanaToken } from '../engine/due-diligence.js';
import { checkSwapPriceGuard } from '../engine/price-guard.js';
import { createSolanaDdMcpServer } from '../mcp/create-server.js';
import { PriceGuardRequestSchema, type TrendingPoolsReport } from '../types/contracts.js';

type Services = Parameters<typeof createSolanaDdMcpServer>[0];
export type CreateAppDeps = Partial<Pick<Services, 'coingecko' | 'solana'>> & { config?: AppConfig };

const publicDir = fileURLToPath(new URL('../../public/', import.meta.url));
const unresolved = new Set([
  'No matching Solana base token found. Enter the mint address to analyze it directly.',
  'The address does not identify a parsed SPL Token mint.',
]);

function tokenError(res: Response, error: unknown) {
  if ((error instanceof HttpError && error.status === 404)
    || (error instanceof Error && unresolved.has(error.message))) {
    res.status(404).json({ error: 'Solana token not found' });
    return;
  }
  res.status(502).json({ error: 'Could not fetch token data from upstream providers' });
}

export function createApp({
  config = loadConfig(),
  coingecko = new CoinGeckoClient(config),
  solana = new SolanaRpcVerifier(config.solanaRpcUrl),
}: CreateAppDeps = {}): Express {
  const app = express();
  const apiTier = config.coingeckoApiTier;
  const services = { coingecko, solana, apiTier };

  app.use((_req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'SAMEORIGIN',
      'Referrer-Policy': 'no-referrer',
    });
    next();
  });
  app.use(cors());
  app.use(express.json({ limit: '100kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, apiTier, solanaRpcUrl: config.solanaRpcUrl, mcpEndpoint: '/mcp', version: '1.0.0' });
  });

  app.get('/api/analyze', async (req, res) => {
    const query = typeof req.query.query === 'string' ? req.query.query.trim() : '';
    if (!query) {
      res.status(400).json({ error: 'Missing query parameter' });
      return;
    }
    try {
      res.json(await analyzeSolanaToken(query, services));
    } catch (error) {
      tokenError(res, error);
    }
  });

  app.post('/api/price-guard', async (req, res) => {
    const input = PriceGuardRequestSchema.safeParse(req.body);
    if (!input.success) {
      res.status(400).json({ error: 'Invalid price guard request', issues: input.error.issues });
      return;
    }
    try {
      res.json(await checkSwapPriceGuard(input.data, services));
    } catch (error) {
      if (error instanceof ZodError) {
        res.status(400).json({ error: 'Invalid price guard request', issues: error.issues });
        return;
      }
      tokenError(res, error);
    }
  });

  app.get('/api/trending', async (req, res) => {
    const raw = req.query.limit;
    const parsed = typeof raw === 'string' && raw.trim() ? Number(raw) : NaN;
    const limit = Number.isFinite(parsed) ? Math.min(20, Math.max(1, Math.trunc(parsed))) : 12;
    try {
      const { pools, sources } = await coingecko.getTrendingSolanaPools(limit);
      const report: TrendingPoolsReport = { generatedAt: new Date().toISOString(), apiTier, pools, provenance: sources };
      res.json(report);
    } catch {
      res.status(502).json({ error: 'Could not fetch trending pools from upstream providers' });
    }
  });

  app.post('/mcp', async (req, res) => {
    const server = createSolanaDdMcpServer(services);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.once('close', () => { void server.close(); });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch {
      if (!res.headersSent) {
        res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal server error' }, id: null });
      } else {
        res.end();
      }
    }
  });

  app.all('/mcp', (_req, res) => {
    res.set('Allow', 'POST').status(405).json({
      jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed' }, id: null,
    });
  });

  app.use(express.static(publicDir));
  const requestError: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    if (error.type === 'entity.too.large') {
      res.status(413).json({ error: 'Request body is too large' });
    } else if (error.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Invalid JSON request body' });
    } else {
      res.status(500).json({ error: 'Internal server error' });
    }
  };
  app.use(requestError);
  return app;
}
