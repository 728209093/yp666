import 'reflect-metadata';
import { mkdir } from 'node:fs/promises';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Response } from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { AppModule } from './app.module.js';
import { uploadDirectory, validateStartup } from './config.js';
import { securityMiddleware } from './security.js';
import { RequestConcurrencyMiddleware, ResilienceService, safeHttpMessage, isInfrastructureFailure } from './resilience.js';

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  constructor(private readonly resilience?: ResilienceService) {}
  catch(error: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    if (response.headersSent) return;
    response.setHeader('Cache-Control', 'no-store');
    if (error instanceof HttpException) {
      const body = error.getResponse();
      const detail = typeof body === 'string' ? body : (body as {message?: string|string[]}).message;
      const message = Array.isArray(detail) ? detail[0] : detail;
      const status = error.getStatus();
      if (status === 503 && this.resilience) response.setHeader('Retry-After', String(this.resilience.retryAfterSeconds()));
      const code = typeof body === 'object' && body !== null && 'code' in body && body.code === 'UPLOAD_TOO_LARGE' ? 'UPLOAD_TOO_LARGE' : undefined;
      // This code is emitted only by the upload policy using validated, published text.
      const publicMessage = code && typeof message === 'string' && message.length <= 300 ? message : safeHttpMessage(status, message);
      response.status(status).json({message: publicMessage, ...(code ? {code} : {})});
      return;
    }
    const infrastructure = isInfrastructureFailure(error);
    if (infrastructure) {
      this.resilience?.recordFailure(error);
      response.setHeader('Retry-After', String(this.resilience?.retryAfterSeconds() || 5));
    }
    Logger.error(error instanceof Error ? `${error.name}: request failed` : 'Unknown server error', 'API');
    response.status(infrastructure ? 503 : 500).json({message: safeHttpMessage(infrastructure ? 503 : 500, '')});
  }
}

async function main() {
  validateStartup();
  await mkdir(uploadDirectory, {recursive: true});
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {bodyParser: false});
  app.getHttpAdapter().getInstance().disable('x-powered-by');
  if (process.env.TRUST_PROXY === 'loopback') app.set('trust proxy', 'loopback');
  app.useBodyParser('json', {limit: '128kb'});
  app.use((error: unknown, _request: unknown, response: Response, next: (error: unknown) => void) => {
    if (response.headersSent) { next(error); return; }
    const candidate = error as {type?: unknown; status?: unknown; statusCode?: unknown};
    const rawStatus = Number(candidate?.status ?? candidate?.statusCode);
    const status = candidate?.type === 'entity.too.large' || rawStatus === 413 ? 413
      : candidate?.type === 'entity.parse.failed' || rawStatus === 400 ? 400 : 500;
    response.setHeader('Cache-Control', 'no-store');
    response.status(status).json({message: safeHttpMessage(status, '')});
  });
  app.use(cookieParser());
  app.use(helmet({crossOriginResourcePolicy: {policy: 'same-site'}}));
  app.use('/api', securityMiddleware());
  const concurrency = app.get(RequestConcurrencyMiddleware);
  app.use('/api', (request: import('express').Request, response: Response, next: import('express').NextFunction) => concurrency.use(request, response, next));
  app.useStaticAssets(uploadDirectory, {prefix: '/uploads/', index: false, dotfiles: 'deny', setHeaders: response => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  }});
  app.setGlobalPrefix('api');
  app.useGlobalFilters(new ApiExceptionFilter(app.get(ResilienceService)));
  app.enableShutdownHooks();
  const port = Number(process.env.API_PORT || process.env.PORT || 3001);
  const host = process.env.API_HOST || process.env.HOST || '127.0.0.1';
  await app.listen(port, host);
  Logger.log(`API ready at http://${host}:${port}/api`, 'Bootstrap');
}

main().catch(error => { Logger.error(error instanceof Error ? error.message : 'API startup failed', 'Bootstrap'); process.exit(1); });
