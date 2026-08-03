import { describe, expect, it, vi } from "vitest";
import { PlatformChannel, type Transport } from "./channel";
import { NativeToWeb, WebToNative } from "./messages";

/**
 * 두 채널을 메모리 상에서 교차 연결하는 한 쌍의 transport.
 * a.post -> b.inbound, b.post -> a.inbound 로 흘려보낸다.
 */
function makeLinkedTransports() {
  let aInbound: ((raw: string) => void) | null = null;
  let bInbound: ((raw: string) => void) | null = null;
  const a: Transport = {
    post: (raw) => queueMicrotask(() => bInbound?.(raw)),
    setInbound: (cb) => {
      aInbound = cb;
      return () => (aInbound = null);
    },
  };
  const b: Transport = {
    post: (raw) => queueMicrotask(() => aInbound?.(raw)),
    setInbound: (cb) => {
      bInbound = cb;
      return () => (bInbound = null);
    },
  };
  return { a, b };
}

describe("PlatformChannel", () => {
  it("delivers a typed message web -> native with validated payload", async () => {
    const { a, b } = makeLinkedTransports();
    const web = new PlatformChannel(a, WebToNative, NativeToWeb);
    const native = new PlatformChannel(b, NativeToWeb, WebToNative);

    const received = vi.fn();
    native.on("navigateTo", received);

    web.send("navigateTo", { path: "/board/12", url: "https://intip.example/board/12" });

    await vi.waitFor(() => expect(received).toHaveBeenCalledTimes(1));
    expect(received.mock.calls[0]?.[0]).toEqual({
      path: "/board/12",
      url: "https://intip.example/board/12",
    });
  });

  it("delivers a typed message web -> native (goHome)", async () => {
    const { a, b } = makeLinkedTransports();
    const web = new PlatformChannel(a, WebToNative, NativeToWeb);
    const native = new PlatformChannel(b, NativeToWeb, WebToNative);

    const received = vi.fn();
    native.on("goHome", received);

    web.send("goHome", { path: "/home" });

    await vi.waitFor(() => expect(received).toHaveBeenCalledTimes(1));
    expect(received.mock.calls[0]?.[0]).toEqual({ path: "/home" });
  });

  it("delivers native -> web (receiveFcmToken)", async () => {
    const { a, b } = makeLinkedTransports();
    const web = new PlatformChannel(a, WebToNative, NativeToWeb);
    const native = new PlatformChannel(b, NativeToWeb, WebToNative);

    const onToken = vi.fn();
    web.on("receiveFcmToken", onToken);
    native.send("receiveFcmToken", "tok-123");

    await vi.waitFor(() => expect(onToken).toHaveBeenCalledWith("tok-123", expect.any(Object)));
  });

  it("delivers a typed message web -> native (navigateTo)", async () => {
    const { a, b } = makeLinkedTransports();
    const web = new PlatformChannel(a, WebToNative, NativeToWeb);
    const native = new PlatformChannel(b, NativeToWeb, WebToNative);

    const received = vi.fn();
    native.on("navigateTo", received);

    web.send("navigateTo", { path: "/board/12", url: "https://intip.example/board/12" });

    await vi.waitFor(() => expect(received).toHaveBeenCalledTimes(1));
    expect(received.mock.calls[0]?.[0]).toEqual({
      path: "/board/12",
      url: "https://intip.example/board/12",
    });
  });

  it("rejects an outgoing message that fails schema validation", () => {
    const { a } = makeLinkedTransports();
    const web = new PlatformChannel(a, WebToNative, NativeToWeb);
    // url 이 빠진 잘못된 payload
    expect(() => web.send("navigateTo", { path: "/x" } as any)).toThrow(/schema validation/);
  });

  it("silently drops foreign inbound (non-protocol 'message')", async () => {
    const { a, b } = makeLinkedTransports();
    const onError = vi.fn();
    const native = new PlatformChannel(b, NativeToWeb, WebToNative, { onError });
    // a.post 는 b 의 inbound 로 감 -> native 가 받음
    a.post(JSON.stringify({ foo: "bar" }));

    await vi.waitFor(() => expect(onError).toHaveBeenCalled());
  });

  it("delivers a typed message web -> native (syncTokenInfo)", async () => {
    const { a, b } = makeLinkedTransports();
    const web = new PlatformChannel(a, WebToNative, NativeToWeb);
    const native = new PlatformChannel(b, NativeToWeb, WebToNative);

    const received = vi.fn();
    native.on("syncTokenInfo", received);

    const tokenInfo = {
      accessToken: "access-123",
      accessTokenExpiredTime: "2025-01-22T23:25:47.754",
      refreshToken: "refresh-456",
      refreshTokenExpiredTime: "2025-02-22T23:25:47.754",
    };
    web.send("syncTokenInfo", tokenInfo);

    await vi.waitFor(() => expect(received).toHaveBeenCalledTimes(1));
    expect(received.mock.calls[0]?.[0]).toEqual(tokenInfo);
  });

  it("delivers a typed message native -> web (tokenInfoUpdated)", async () => {
    const { a, b } = makeLinkedTransports();
    const web = new PlatformChannel(a, WebToNative, NativeToWeb);
    const native = new PlatformChannel(b, NativeToWeb, WebToNative);

    const received = vi.fn();
    web.on("tokenInfoUpdated", received);

    const tokenInfo = {
      accessToken: "access-789",
      accessTokenExpiredTime: "2025-01-23T00:00:00.000",
      refreshToken: "refresh-999",
      refreshTokenExpiredTime: "2025-02-23T00:00:00.000",
    };
    native.send("tokenInfoUpdated", tokenInfo);

    await vi.waitFor(() => expect(received).toHaveBeenCalledTimes(1));
    expect(received.mock.calls[0]?.[0]).toEqual(tokenInfo);
  });

  it("supports request/reply correlation by id", async () => {
    const { a, b } = makeLinkedTransports();
    const web = new PlatformChannel(a, WebToNative, NativeToWeb);
    const native = new PlatformChannel(b, NativeToWeb, WebToNative);

    native.on("requestAppUpdate", (_value, msg) => {
      native.reply(msg, "navigate", "/updated");
    });

    const res = await web.request("requestAppUpdate");
    expect(res).toMatchObject({ event: "navigate", value: "/updated" });
  });
});
