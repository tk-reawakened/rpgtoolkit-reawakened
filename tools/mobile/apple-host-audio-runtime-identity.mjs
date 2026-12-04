const webkitUserAgentToken = (userAgent) => userAgent.match(/AppleWebKit\/([\d.]+)/u)?.[1] ?? null;

export function observedCapacitorIosIdentity(userAgent, automationHints, manifest) {
  return {
    kind: "unverified-host",
    observedHostPlatform: "capacitor-ios",
    identityFailure: "Only Capacitor's runtime platform and the browser user agent were observed; native app identity, exact iOS version, and WKWebView engine version were not independently observed.",
    browserName: null,
    browserVersion: null,
    browserVersionSource: "not-independently-observed",
    capacitorPlatform: "ios",
    userAgent,
    osName: null,
    osVersion: null,
    osVersionSource: "not-independently-observed",
    webkitVersion: null,
    webkitVersionSource: "not-independently-observed",
    webkitUserAgentToken: webkitUserAgentToken(userAgent),
    automationHints,
    runtimeIdentitySource: "capacitor.getPlatform-and-navigator.userAgent",
    buildIdentity: {
      capacitorCoreVersion: manifest.buildIdentity.capacitorCoreVersion,
      capacitorIosVersion: manifest.buildIdentity.capacitorIosVersion,
      capacitorCliVersion: manifest.buildIdentity.capacitorCliVersion,
    },
  };
}
