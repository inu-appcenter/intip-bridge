import type { z } from "zod";

/**
 * 전송 계층 추상화. 어댑터(web/native)가 구현한다.
 * 채널은 직렬화된 문자열만 다루며, 실제 운반(postMessage/onMessage 등)은 모른다.
 */
export interface Transport {
  /** 직렬화된 메시지를 상대편으로 내보낸다. */
  post(raw: string): void;
  /**
   * 수신 raw 문자열 콜백을 등록한다. 해제 함수를 반환한다.
   * (web: window 'message' 리스너 / native: WebView onMessage 핸들러 연결)
   */
  setInbound(onRaw: (raw: string) => void): () => void;
}

/** discriminated-union 메시지 스키마의 최소 형태. */
type MessageSchema = z.ZodType<{ event: string; value?: unknown; id?: string; v?: number }>;

type Inferred<S extends MessageSchema> = z.infer<S>;
type EventOf<M extends { event: string }> = M["event"];
type MemberFor<M extends { event: string }, E extends string> = Extract<M, { event: E }>;
type ValueFor<M extends { event: string; value?: unknown }, E extends string> =
  MemberFor<M, E> extends { value?: infer V } ? V : never;

/** send 의 가변 인자: value 가 필수면 [value], 생략 가능하면 [value?]. */
type SendArgs<M extends { event: string; value?: unknown }, E extends string> =
  [ValueFor<M, E>] extends [undefined]
    ? [value?: undefined]
    : undefined extends ValueFor<M, E>
      ? [value?: ValueFor<M, E>]
      : [value: ValueFor<M, E>];

export interface ChannelOptions {
  /** 스키마 검증 실패 등 비정상 메시지를 받았을 때 호출. */
  onError?: (error: unknown, raw: string) => void;
  /** request() 기본 타임아웃(ms). 기본 10초. */
  requestTimeoutMs?: number;
}

let __idSeq = 0;
function nextId(): string {
  __idSeq = (__idSeq + 1) % Number.MAX_SAFE_INTEGER;
  return `${Date.now().toString(36)}-${__idSeq.toString(36)}`;
}

/** 이중 stringify 방어 파서 (네이티브가 문자열을 한 번 더 감싸는 경우 대비). */
function tryParse(raw: string): unknown {
  let parsed: unknown = JSON.parse(raw);
  if (typeof parsed === "string") parsed = JSON.parse(parsed);
  return parsed;
}

/**
 * 양방향 타입드 메시지 채널.
 *
 * @typeParam Out 이 채널이 *보내는* 메시지 스키마
 * @typeParam In  이 채널이 *받는* 메시지 스키마
 */
export class PlatformChannel<Out extends MessageSchema, In extends MessageSchema> {
  private readonly listeners = new Map<string, Set<(value: any, msg: Inferred<In>) => void>>();
  private readonly pending = new Map<string, { resolve: (m: Inferred<In>) => void; reject: (e: unknown) => void; timer: ReturnType<typeof setTimeout> }>();
  private readonly teardown: () => void;
  private readonly requestTimeoutMs: number;

  constructor(
    private readonly transport: Transport,
    private readonly outSchema: Out,
    private readonly inSchema: In,
    private readonly options: ChannelOptions = {},
  ) {
    this.requestTimeoutMs = options.requestTimeoutMs ?? 10_000;
    this.teardown = transport.setInbound((raw) => this.handleRaw(raw));
  }

  /** event 에 맞는 payload 를 검증 후 전송한다. */
  send<E extends EventOf<Inferred<Out>>>(event: E, ...args: SendArgs<Inferred<Out>, E>): void {
    this.dispatch(event, args[0], undefined);
  }

  /**
   * 요청을 보내고 동일 id 로 돌아오는 응답을 기다린다.
   * 상대편은 핸들러에서 `reply(incoming, ...)` 로 응답한다.
   */
  request<E extends EventOf<Inferred<Out>>>(
    event: E,
    ...args: SendArgs<Inferred<Out>, E>
  ): Promise<Inferred<In>> {
    const id = nextId();
    return new Promise<Inferred<In>>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`[PlatformChannel] request '${String(event)}' timed out`));
      }, this.requestTimeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.dispatch(event, args[0], id);
    });
  }

  /** 받은 메시지에 대한 응답을 같은 id 로 돌려보낸다. */
  reply<E extends EventOf<Inferred<Out>>>(
    incoming: Inferred<In>,
    event: E,
    ...args: SendArgs<Inferred<Out>, E>
  ): void {
    this.dispatch(event, args[0], incoming.id);
  }

  /** event 수신 리스너를 등록한다. 해제 함수를 반환한다. */
  on<E extends EventOf<Inferred<In>>>(
    event: E,
    handler: (value: ValueFor<Inferred<In>, E>, msg: MemberFor<Inferred<In>, E>) => void,
  ): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(handler as (value: any, msg: Inferred<In>) => void);
    return () => set!.delete(handler as (value: any, msg: Inferred<In>) => void);
  }

  /** 채널을 닫고 모든 리스너/inbound 구독을 해제한다. */
  dispose(): void {
    this.teardown();
    this.listeners.clear();
    for (const { reject, timer } of this.pending.values()) {
      clearTimeout(timer);
      reject(new Error("[PlatformChannel] disposed"));
    }
    this.pending.clear();
  }

  // -- 내부 -----------------------------------------------------------------

  private dispatch(event: string, value: unknown, id: string | undefined): void {
    const envelope = { event, value, v: 1, ...(id ? { id } : {}) };
    const result = this.outSchema.safeParse(envelope);
    if (!result.success) {
      this.options.onError?.(result.error, JSON.stringify(envelope));
      throw new Error(`[PlatformChannel] outgoing '${event}' failed schema validation: ${result.error.message}`);
    }
    this.transport.post(JSON.stringify(result.data));
  }

  private handleRaw(raw: string): void {
    if (typeof raw !== "string" || raw.length === 0) return;

    let parsed: unknown;
    try {
      parsed = tryParse(raw);
    } catch (error) {
      this.options.onError?.(error, raw);
      return;
    }

    const result = this.inSchema.safeParse(parsed);
    if (!result.success) {
      // 다른 출처의 'message' 이벤트(iframe 등)는 여기서 조용히 걸러진다.
      this.options.onError?.(result.error, raw);
      return;
    }

    const msg = result.data as Inferred<In>;

    if (msg.id) {
      const waiting = this.pending.get(msg.id);
      if (waiting) {
        clearTimeout(waiting.timer);
        this.pending.delete(msg.id);
        waiting.resolve(msg);
        return;
      }
    }

    const set = this.listeners.get(msg.event);
    if (set) for (const handler of set) handler(msg.value, msg);
  }
}
