import { Controller, Get, Injectable, CanActivate, ExecutionContext, Logger, ServiceUnavailableException, type CallHandler, type NestInterceptor } from '@nestjs/common';
import type { Request, Response, NextFunction } from 'express';
import type { Observable } from 'rxjs';
import type { DatabaseService } from './database.service.js';

type CircuitState = 'closed' | 'open' | 'half-open';

/** A small, deterministic circuit breaker for infrastructure readiness checks. */
export class CircuitBreaker {
  private state: CircuitState = 'closed';
  private failures = 0;
  private openedAt = 0;
  private probeInFlight = false;

  constructor(
    private readonly failureThreshold = 3,
    private readonly openMilliseconds = 15_000,
  ) {}

  get currentState(): CircuitState { return this.state; }
  get failureCount(): number { return this.failures; }

  canServe(now = Date.now()) {
    if (this.state === 'closed') return true;
    if (this.state === 'open' && now - this.openedAt >= this.openMilliseconds) {
      this.state = 'half-open';
      this.probeInFlight = false;
    }
    return false;
  }

  acquireProbe(now = Date.now()) {
    if (this.state === 'open' && now - this.openedAt < this.openMilliseconds) return false;
    if (this.state === 'open') {
      this.state = 'half-open';
      this.probeInFlight = false;
    }
    if (this.state === 'half-open') {
      if (this.probeInFlight) return false;
      this.probeInFlight = true;
      return true;
    }
    return true;
  }

  success() {
    this.failures = 0;
    this.openedAt = 0;
    this.probeInFlight = false;
    this.state = 'closed';
  }

  failure(now = Date.now()) {
    this.probeInFlight = false;
    this.failures += 1;
    if (this.state === 'half-open' || this.failures >= this.failureThreshold) {
      this.state = 'open';
      this.openedAt = now;
    }
  }

  retryAfterSeconds(now = Date.now()) {
    if (this.state !== 'open') return 1;
    return Math.max(1, Math.ceil((this.openMilliseconds - (now - this.openedAt)) / 1000));
  }
}

const infrastructureCodes = new Set([
  'P1001', 'P1002', 'P1008', 'P1017', 'P2024',
  'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE',
  'PROTOCOL_CONNECTION_LOST', 'ER_CON_COUNT_ERROR', 'ER_TOO_MANY_USER_CONNECTIONS',
  'ER_SERVER_SHUTDOWN', 'ER_SERVER_GONE_ERROR',
]);

function errorParts(error: unknown): unknown[] {
  const parts: unknown[] = [];
  let current: unknown = error;
  for (let depth = 0; current && depth < 4; depth += 1) {
    parts.push(current);
    if (typeof current === 'object' && current !== null && 'cause' in current) current = (current as {cause?: unknown}).cause;
    else break;
  }
  return parts;
}

/** Only connection/pool/startup failures trip the breaker; business errors do not. */
export function isInfrastructureFailure(error: unknown) {
  return errorParts(error).some(part => {
    if (!part || typeof part !== 'object') return false;
    const value = part as {name?: unknown;code?: unknown;errno?: unknown;message?: unknown};
    const code = String(value.code ?? value.errno ?? '').toUpperCase();
    if (infrastructureCodes.has(code)) return true;
    const name = String(value.name ?? '');
    if (/PrismaClient(?:Initialization|RustPanic)Error/.test(name)) return true;
    const message = String(value.message ?? '').toLowerCase();
    return /(?:database|connection|pool|server).{0,32}(?:refused|reset|closed|lost|unavailable|timeout|too many|gone away)/i.test(message);
  });
}

@Injectable()
export class ResilienceService {
  readonly circuit = new CircuitBreaker();
  private timer?: NodeJS.Timeout;
  private probing = false;
  private lastProbeAt = 0;

  constructor(private readonly database: DatabaseService) {}

  onModuleInit() {
    // DatabaseService connects before this dependent provider initializes. The first
    // probe is deliberately asynchronous so app startup never blocks on a second query.
    void this.probe();
    this.timer = setInterval(() => { void this.probe(); }, 5_000);
    this.timer.unref();
  }

  async onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  isAvailable() { return this.circuit.canServe(); }
  retryAfterSeconds() { return this.circuit.retryAfterSeconds(); }
  recordFailure(error: unknown) {
    if (isInfrastructureFailure(error)) this.circuit.failure();
  }
  recordSuccess() { this.circuit.success(); this.lastProbeAt = Date.now(); }

  async probe() {
    if (this.probing || !this.circuit.acquireProbe()) return false;
    this.probing = true;
    try {
      await this.database.$queryRaw`SELECT 1`;
      this.recordSuccess();
      return true;
    } catch (error) {
      this.circuit.failure();
      Logger.warn(`Database readiness probe failed (${this.circuit.failureCount}/${3}).`, 'Resilience');
      return false;
    } finally {
      this.probing = false;
    }
  }

  readinessAgeMilliseconds() { return this.lastProbeAt ? Date.now() - this.lastProbeAt : null; }
}

@Injectable()
export class ResilienceGuard implements CanActivate {
  constructor(private readonly resilience: ResilienceService) {}
  canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<Request>();
    const path = request.path || request.url.split('?')[0];
    // Liveness must remain usable while the database is down. Health is allowed
    // through so its real query can return a precise 503 to monitoring.
    if (path.endsWith('/live') || path.endsWith('/health')) return true;
    if (this.resilience.isAvailable()) return true;
    throw new ServiceUnavailableException('服务暂时不可用，请稍后重试');
  }
}

@Controller()
export class ResilienceController {
  @Get('live')
  live() { return {status: 'ok'}; }
}

/** Reject excess API work instead of queueing unbounded requests in Node. */
@Injectable()
export class RequestConcurrencyMiddleware {
  private active = 0;
  constructor(private readonly maximum = 250) {}
  use(request: Request, response: Response, next: NextFunction) {
    const path = request.path || request.url.split('?')[0];
    if (path.endsWith('/live')) { next(); return; }
    if (this.active >= this.maximum) {
      response.setHeader('Retry-After', '2');
      response.status(429).json({message: '请求较多，请稍后重试'});
      return;
    }
    this.active += 1;
    let released = false;
    const release = () => { if (!released) { released = true; this.active -= 1; } };
    response.once('finish', release);
    response.once('close', release);
    try { next(); } catch (error) { release(); throw error; }
  }
  get current() { return this.active; }
}

export function safeHttpMessage(status: number, detail: unknown) {
  const defaults: Record<number,string> = {
    400: '请求参数不正确', 401: '请先登录', 403: '无权执行此操作', 404: '资源不存在',
    409: '请求冲突', 413: '请求内容过大', 422: '请求无法处理', 429: '请求较多，请稍后重试',
    500: '服务暂时不可用，请稍后重试', 503: '服务暂时不可用，请稍后重试',
  };
  const candidate = typeof detail === 'string' ? detail.trim() : '';
  if (!candidate || candidate.length > 240 || /(?:mysql:\/\/|\bselect\b|\binsert\b|\bupdate\b|\bdelete\b|\/opt\/|node_modules|stack|errno\s*[:=])/i.test(candidate)) return defaults[status] || '请求未完成';
  return candidate;
}
