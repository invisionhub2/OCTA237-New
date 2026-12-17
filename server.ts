import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ConfigurationError, NotFoundError } from './src/domain/errors/app-error.ts';
import { parseServerConfig } from './src/infrastructure/config/server-env.ts';
import { createAppContainer } from './src/infrastructure/di/container.ts';
import { serializeHttpError } from './src/server/http/error-mapper.ts';
import {
  correlationIdMiddleware,
  createErrorHandlerMiddleware,
  securityHeadersMiddleware,
} from './src/server/middleware/request.middleware.ts';
import { createApiV1Router } from './src/server/routes/api.routes.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer(): Promise<void> {
  const app = express();
  const port = Number(process.env.PORT) || 3000;
  const isProduction = process.env.NODE_ENV === 'production';

  app.use(securityHeadersMiddleware);
  app.use(correlationIdMiddleware);
  app.use(
    express.json({
      limit: '6mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: string }).rawBody = buf.toString('utf8');
      },
    }),
  );

  let container;
  try {
    const runtimeConfig = parseServerConfig();
    app.set('trust proxy', runtimeConfig.trustProxy);
    container = createAppContainer();
  } catch (error) {
    if (error instanceof ConfigurationError) {
      console.error(
        JSON.stringify({
          timestamp: new Date().toISOString(),
          level: 'error',
          code: error.code,
          message: error.internalMessage ?? error.message,
        }),
      );
      process.exit(1);
    }
    throw error;
  }

  app.use('/api/v1', createApiV1Router(container));
  app.use('/api', (req, res) => {
    const correlationId = (req as { correlationId?: string }).correlationId;
    const serialized = serializeHttpError(new NotFoundError('API endpoint'), correlationId);
    res.status(serialized.statusCode).json(serialized.body);
  });

  app.use(createErrorHandlerMiddleware(container.logger, container.errorMonitor));

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const rootDist = path.resolve(__dirname, 'dist');
    const parentDist = path.resolve(__dirname, '..', 'dist');
    const distDir = fs.existsSync(rootDist) ? rootDist : parentDist;
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = app.listen(port, '0.0.0.0', () => {
    container.logger.info('JAMB Examination Intelligence Platform server listening', {
      port,
      mode: isProduction ? 'production' : 'development',
      persistence: container.storageBackend,
      queueBackend: container.queueBackend,
    });
  });

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    container.logger.info('Graceful shutdown initiated', { signal });

    const forceTimer = setTimeout(() => {
      container.logger.error('Graceful shutdown timed out; forcing exit', { signal });
      process.exit(1);
    }, 10_000);
    forceTimer.unref();

    try {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
      await container.close();
      container.logger.info('Graceful shutdown complete', { signal });
      process.exit(0);
    } catch (error) {
      container.errorMonitor.captureException({
        error,
        path: 'process.shutdown',
        code: 'SHUTDOWN_ERROR',
      });
      process.exit(1);
    }
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('unhandledRejection', (reason) => {
    container.errorMonitor.captureException({
      error: reason,
      path: 'process.unhandledRejection',
      code: 'UNHANDLED_REJECTION',
    });
  });
  process.on('uncaughtException', (error) => {
    container.errorMonitor.captureException({
      error,
      path: 'process.uncaughtException',
      code: 'UNCAUGHT_EXCEPTION',
    });
    void shutdown('uncaughtException');
  });
}

void startServer();
