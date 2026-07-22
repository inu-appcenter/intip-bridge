# @inu-appcenter/intip-bridge

`intip-mobile-app`(네이티브, Expo) ↔ `inu-portal-web`(웹, Vite) 사이의 WebView 브릿지를
**Zod 스키마로 엄격하게 타입화한 단일 소스 패키지**. 양쪽 레포가 이 패키지를 공유 import 하여
동일한 메시지 스키마로 직렬화/검증한다.

- **단일 소스 스키마** — 모든 메시지가 `messages.ts`의 Zod discriminated union으로 정의됨.
  `event`별 `value` 타입이 컴파일 타임에 강제되고, 런타임에는 경계에서 검증됨.
- **PlatformChannel** — `postMessage`/`onMessage` 등 운반 수단을 추상화. 앱은
  `channel.send(event, value)` / `channel.on(event, handler)`만 다룬다.
- **양방향 대칭** — Web→Native, Native→Web 모두 같은 `{ event, value, v, id }` 봉투를 사용.

## 설치 (GitHub Packages)

소비 레포의 루트에 `.npmrc` 추가:

```
@inu-appcenter:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${GITHUB_TOKEN}
```

그 다음:

```sh
npm install @inu-appcenter/intip-bridge
```

> `GITHUB_TOKEN`은 `read:packages` 권한이 있는 PAT. CI는 `secrets.GITHUB_TOKEN` 사용.

## 사용

### 웹 (inu-portal-web)

```ts
import { createWebChannel } from "@inu-appcenter/intip-bridge/web";

const channel = createWebChannel(); // ReactNativeWebView 없으면(브라우저/구앱) null
if (channel) {
  channel.send("navigateTo", { path: "/board/12", url: location.origin + "/board/12" });
  channel.on("receiveFcmToken", (token) => syncFcmToken(token));
  channel.on("navigate", (path) => router.navigate(path));
}
```

### 네이티브 (intip-mobile-app)

```ts
import { createNativeChannel } from "@inu-appcenter/intip-bridge/native";

const { channel, onMessage } = createNativeChannel(webViewRef);
channel.on("navigateTo", ({ path, url }) => pushWebView(url));
channel.on("goBack", () => popWebView());
channel.send("receiveFcmToken", token);

// <WebView ref={webViewRef} onMessage={onMessage} />
```

> `/native` 엔트리는 `react-native-webview`(>=13)를 타입으로만 사용한다. 의도적으로
> `peerDependencies`에 넣지 않았는데, GitHub Packages 레지스트리가 `peerDependenciesMeta`
> (optional 플래그)를 메타데이터에서 누락시켜 웹 소비자 설치 시 react-native까지
> 끌려오기 때문. 네이티브 앱은 `react-native-webview`를 직접 dependency로 설치할 것.

## 새 메시지 추가

1. `src/messages.ts`의 `WebToNative` 또는 `NativeToWeb` union에 `def("event", payloadSchema)` 추가.
2. 버전 올려 publish → 양쪽 레포에서 업데이트.

타입과 검증이 자동으로 따라오므로 양쪽이 동기화된다.

## 개발

```sh
npm install --legacy-peer-deps   # react-native-webview가 RN peer를 끌어옴
npm run typecheck
npm test
npm run build
```

## 배포

`vX.Y.Z` 태그 push → `.github/workflows/publish.yml`가 GitHub Packages로 publish.

```sh
npm version patch && git push --follow-tags
```
