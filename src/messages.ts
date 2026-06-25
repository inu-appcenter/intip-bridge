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
export type NavigateToPayload = z.infer<typeof NavigateToPayload>;

// ---------------------------------------------------------------------------
// Web -> Native
// ---------------------------------------------------------------------------

/**
 * 웹이 네이티브로 보내는 메시지. 기존 intip 브릿지 프로토콜과 event 이름을
 * 그대로 유지하여 마이그레이션 비용을 최소화한다.
 */
export const WebToNative = z.discriminatedUnion("event", [
  // 멀티 웹뷰 스택
  def("navigateTo", NavigateToPayload),
  voidDef("goBack"),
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
export type WebToNative = z.infer<typeof WebToNative>;
export type WebToNativeEvent = WebToNative["event"];

// ---------------------------------------------------------------------------
// Native -> Web
// ---------------------------------------------------------------------------

/**
 * 네이티브가 웹으로 보내는 메시지. 기존에는 injectJavaScript 로 전역 함수를
 * 직접 호출했으나, 이제 동일한 봉투를 ref.postMessage 로 보내 대칭을 맞춘다.
 */
export const NativeToWeb = z.discriminatedUnion("event", [
  // FCM 토큰 전달 (기존 window.onReceiveFcmToken)
  def("receiveFcmToken", z.string()),
  // 푸시 탭 딥링크 (기존 window.__intipNavigate)
  def("navigate", z.string()),
]);
export type NativeToWeb = z.infer<typeof NativeToWeb>;
export type NativeToWebEvent = NativeToWeb["event"];

// ---------------------------------------------------------------------------
// 유틸 타입
// ---------------------------------------------------------------------------

/** 임의 방향의 메시지 유니온. */
export type AnyMessage = WebToNative | NativeToWeb;

/** 특정 유니온에서 event 에 해당하는 멤버의 value 타입을 뽑는다. */
export type ValueOf<U extends { event: string; value?: unknown }, E extends U["event"]> =
  Extract<U, { event: E }> extends { value?: infer V } ? V : never;
