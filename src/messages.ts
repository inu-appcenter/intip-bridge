import { z } from "zod";

/**
 * 모든 브릿지 메시지의 단일 소스(single source of truth).
 *
 * 웹(inu-portal-web)과 네이티브(intip-mobile-app)가 이 패키지를 공유 import 하여
 * 동일한 스키마로 직렬화/검증한다. event 별 payload 타입은 discriminated union
 * 으로 강제되며, 런타임에는 Zod 가 경계에서 검증한다.
 *
 * 봉투(envelope) 공통 필드:
 *   - event: 메시지 종류 (discriminator)
 *   - value: event 에 따라 타입이 결정되는 payload
 *   - v:     스키마 버전 (구앱/구웹 공존 시 migration 분기용)
 *   - id:    요청-응답 상관관계용 선택 식별자
 *
 * NOTE: 공개 타입(WebToNative/NativeToWeb)은 **구체 union 으로 직접 작성**한다.
 * `z.infer<typeof Schema>` 로 노출하면 생성된 .d.ts 가 소비자의 zod 메이저
 * 버전으로 해석되어(예: web=zod4, native=zod3) discriminated union 이 풀리지
 * 않는 문제가 있다. 스키마와의 일치는 아래 컴파일 타임 가드로 강제한다.
 */

export const PROTOCOL_VERSION = 1 as const;

/** 모든 메시지에 공통으로 붙는 메타 필드. */
const META = {
  v: z.literal(PROTOCOL_VERSION).optional(),
  id: z.string().optional(),
} as const;

/** payload 가 있는 메시지 멤버를 정의한다. */
const def = <E extends string, V extends z.ZodTypeAny>(event: E, value: V) =>
  z.object({ event: z.literal(event), value, ...META });

/** payload 가 없는(void) 메시지 멤버를 정의한다. */
const voidDef = <E extends string>(event: E) =>
  z.object({ event: z.literal(event), value: z.undefined().optional(), ...META });

// ---------------------------------------------------------------------------
// 공유 payload 스키마
// ---------------------------------------------------------------------------

/** 멀티 웹뷰 스택 push 시 전달되는 라우팅 정보. */
export const NavigateToPayload = z.object({
  path: z.string(),
  url: z.string().url(),
});
export type NavigateToPayload = { path: string; url: string };

/** 홈 탭 경로로 복귀 시 전달되는 목표 path (풀 웹뷰 스택 collapse 대상). */
export const GoHomePayload = z.object({
  path: z.string(),
});
export type GoHomePayload = { path: string };

// ---------------------------------------------------------------------------
// 스키마 (런타임 검증) — 비공개. 공개는 z.ZodType<...> 로 캐스팅해 내보낸다.
// ---------------------------------------------------------------------------

const webToNativeSchema = z.discriminatedUnion("event", [
  // 멀티 웹뷰 스택
  def("navigateTo", NavigateToPayload),
  voidDef("goBack"),
  // 메인 탭(홈) 경로 복귀: 풀 네이티브 스택을 root 로 collapse 후 root 를
  // 해당 path 로 SPA 이동 — 서브페이지 안에서 홈 이동 시 그 서브페이지
  // 자신의 웹뷰 안에서 렌더링되는 문제를 막는다.
  def("goHome", GoHomePayload),
  // 웜 웹뷰 풀: 링크 touchstart 인텐트 (Tier 3)
  def("prewarm", NavigateToPayload),
  // 세션 / 업데이트
  def("loginSuccess", z.string().optional()),
  voidDef("requestAppUpdate"),
  // OS 설정 화면
  voidDef("openAppSettings"),
  voidDef("requestPermissionSettings"),
  // 진단 / 라이프사이클
  def("logWebDiagnostics", z.string()),
  def("onLaunchWebCleanupFinished", z.string().optional()),
  // 셸이 주입한 옵저버가 보내는 채널
  def("routeChange", z.string()),
  def("jsAlert", z.string()),
]);

const nativeToWebSchema = z.discriminatedUnion("event", [
  // FCM 토큰 전달 (기존 window.onReceiveFcmToken)
  def("receiveFcmToken", z.string()),
  // 푸시 탭 딥링크 (기존 window.__intipNavigate)
  def("navigate", z.string()),
  // 웜 웹뷰 풀: parked 인스턴스 suspend(false)/resume(true) (Tier 3)
  def("setActive", z.boolean()),
]);

// ---------------------------------------------------------------------------
// 공개 타입 (zod 비의존 구체 union)
// ---------------------------------------------------------------------------

/** 모든 메시지에 붙는 메타. */
type Meta = { v?: typeof PROTOCOL_VERSION; id?: string };

/** 웹이 네이티브로 보내는 메시지. */
export type WebToNative =
  | ({ event: "navigateTo"; value: NavigateToPayload } & Meta)
  | ({ event: "goBack"; value?: undefined } & Meta)
  | ({ event: "goHome"; value: GoHomePayload } & Meta)
  | ({ event: "prewarm"; value: NavigateToPayload } & Meta)
  | ({ event: "loginSuccess"; value?: string } & Meta)
  | ({ event: "requestAppUpdate"; value?: undefined } & Meta)
  | ({ event: "openAppSettings"; value?: undefined } & Meta)
  | ({ event: "requestPermissionSettings"; value?: undefined } & Meta)
  | ({ event: "logWebDiagnostics"; value: string } & Meta)
  | ({ event: "onLaunchWebCleanupFinished"; value?: string } & Meta)
  | ({ event: "routeChange"; value: string } & Meta)
  | ({ event: "jsAlert"; value: string } & Meta);
export type WebToNativeEvent = WebToNative["event"];

/** 네이티브가 웹으로 보내는 메시지. */
export type NativeToWeb =
  | ({ event: "receiveFcmToken"; value: string } & Meta)
  | ({ event: "navigate"; value: string } & Meta)
  | ({ event: "setActive"; value: boolean } & Meta);
export type NativeToWebEvent = NativeToWeb["event"];

// ---------------------------------------------------------------------------
// 컴파일 타임 drift 가드 — 스키마 추론 타입과 공개 타입이 어긋나면 빌드 실패.
// (패키지 자체 zod 로 해석되며, 외부로 노출되지 않는다.)
// ---------------------------------------------------------------------------

type Exact<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assert<T extends true> = T;
type _AssertWebToNative = Assert<Exact<z.infer<typeof webToNativeSchema>, WebToNative>>;
type _AssertNativeToWeb = Assert<Exact<z.infer<typeof nativeToWebSchema>, NativeToWeb>>;

// ---------------------------------------------------------------------------
// 공개 스키마 (값) — 깨끗한 z.ZodType<...> 타입으로 노출해 소비자 zod 결합을 끊는다.
// ---------------------------------------------------------------------------

export const WebToNative = webToNativeSchema as unknown as z.ZodType<WebToNative>;
export const NativeToWeb = nativeToWebSchema as unknown as z.ZodType<NativeToWeb>;

// ---------------------------------------------------------------------------
// 유틸 타입
// ---------------------------------------------------------------------------

/** 임의 방향의 메시지 유니온. */
export type AnyMessage = WebToNative | NativeToWeb;

/** 특정 유니온에서 event 에 해당하는 멤버의 value 타입을 뽑는다. */
export type ValueOf<U extends { event: string; value?: unknown }, E extends U["event"]> =
  Extract<U, { event: E }> extends { value?: infer V } ? V : never;
