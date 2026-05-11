import { Logger } from '@nestjs/common';
import type { Request, Response, NextFunction } from 'express';
import { ALGORAND_TESTNET_CAIP2, USDC_TESTNET_ASA_ID } from '@x402/avm';

// `@x402/core/server` and `@x402/avm/exact/server` are package-export subpaths.
// Classic TypeScript moduleResolution doesn't honor these, so we require()
// at runtime and rely on Node's resolver. The HTTPAdapter interface is small
// enough to re-declare locally rather than fighting TS resolution.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { x402ResourceServer, x402HTTPResourceServer, HTTPFacilitatorClient } = require('@x402/core/server');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { ExactAvmScheme: ServerScheme } = require('@x402/avm/exact/server');

const log = new Logger('X402Resource');

interface HTTPAdapter {
  getHeader(name: string): string | undefined;
  getMethod(): string;
  getPath(): string;
  getUrl(): string;
  getAcceptHeader(): string;
  getUserAgent(): string;
  getQueryParams?(): Record<string, string | string[]>;
  getQueryParam?(name: string): string | string[] | undefined;
  getBody?(): unknown;
}

class ExpressAdapter implements HTTPAdapter {
  constructor(private readonly req: Request) {}
  getHeader(name: string): string | undefined {
    const v = this.req.get(name);
    return v ?? undefined;
  }
  getMethod() { return this.req.method; }
  getPath() { return this.req.path; }
  getUrl() {
    return `${this.req.protocol}://${this.req.get('host')}${this.req.originalUrl}`;
  }
  getAcceptHeader() { return this.req.get('accept') ?? ''; }
  getUserAgent() { return this.req.get('user-agent') ?? ''; }
  getQueryParams() { return this.req.query as Record<string, string | string[]>; }
  getQueryParam(name: string) { return this.req.query[name] as string | string[] | undefined; }
  getBody() { return (this.req as any).body; }
}

export interface X402ResourceConfig {
  payTo: string;
  facilitatorUrl: string;
  /** Default '$0.01'. */
  price?: string;
  description?: string;
}

/**
 * Builds an Express middleware that gates `GET /weather` behind an x402
 * payment of USDC on Algorand TestNet. Mirrors `@x402/hono`'s
 * `paymentMiddleware` for Express / Connect-style stacks.
 */
export function buildWeatherMiddleware(config: X402ResourceConfig) {
  const facilitatorClient = new HTTPFacilitatorClient({ url: config.facilitatorUrl });
  const server = new x402ResourceServer(facilitatorClient);
  server.register(ALGORAND_TESTNET_CAIP2, new ServerScheme());

  const routes = {
    'GET /weather': {
      accepts: [
        {
          scheme: 'exact',
          price: config.price ?? '$0.01',
          network: ALGORAND_TESTNET_CAIP2,
          payTo: config.payTo,
          extra: { asset: USDC_TESTNET_ASA_ID },
        },
      ],
      description:
        config.description ??
        'Access to protected weather API. To access this content, please pay $0.01 Algorand Testnet USDC.',
    },
  };

  const httpServer = new x402HTTPResourceServer(server, routes);
  let initPromise: Promise<void> | null = httpServer.initialize().catch((e: unknown) => {
    log.error(`x402 facilitator initialize failed: ${(e as Error).message}`);
    initPromise = null;
    throw e;
  });
  let isInitialized = false;

  return async function x402Middleware(req: Request, res: Response, next: NextFunction): Promise<void> {
    const adapter = new ExpressAdapter(req);
    const context = {
      adapter,
      path: req.path,
      method: req.method,
      paymentHeader: req.get('payment-signature') || req.get('x-payment'),
    };

    if (!httpServer.requiresPayment(context)) return next();

    if (!isInitialized) {
      try {
        if (!initPromise) initPromise = httpServer.initialize();
        await initPromise;
        isInitialized = true;
      } catch (e) {
        return next(e);
      }
    }

    let result: any;
    try {
      result = await httpServer.processHTTPRequest(context);
    } catch (e) {
      return next(e);
    }

    if (result.type === 'no-payment-required') return next();

    if (result.type === 'payment-error') {
      const r = result.response;
      log.warn(`payment-error status=${r.status}`);
      Object.entries(r.headers).forEach(([k, v]) => res.setHeader(k, String(v)));
      res.status(r.status);
      if (r.isHtml) {
        res.type('html').send(String(r.body ?? ''));
      } else {
        res.json(r.body || {});
      }
      return;
    }

    // payment-verified — buffer the handler's response, then settle and add
    // the Payment-Response header before sending.
    const { paymentPayload, paymentRequirements, declaredExtensions } = result;
    const originalSend = res.send.bind(res);
    let captured = false;

    res.send = ((body: any) => {
      if (captured) return res;
      captured = true;

      (async () => {
        const responseBody = Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
        const responseHeaders: Record<string, string> = {};
        for (const [k, v] of Object.entries(res.getHeaders())) {
          responseHeaders[k] = String(v);
        }
        try {
          const settleResult = await httpServer.processSettlement(
            paymentPayload,
            paymentRequirements,
            declaredExtensions,
            { request: context, responseBody, responseHeaders },
          );
          if (settleResult.success) {
            Object.entries(settleResult.headers).forEach(([k, v]) =>
              res.setHeader(k, String(v)),
            );
            originalSend(body);
          } else {
            const r = settleResult.response;
            log.warn(`settlement failed: ${settleResult.errorReason ?? 'unknown'}`);
            Object.entries(r.headers).forEach(([k, v]) => res.setHeader(k, String(v)));
            res.status(r.status);
            originalSend(r.isHtml ? String(r.body ?? '') : JSON.stringify(r.body ?? {}));
          }
        } catch (e) {
          log.error(`settlement error: ${(e as Error).message}`);
          originalSend(body);
        }
      })();
      return res;
    }) as any;

    next();
  };
}
