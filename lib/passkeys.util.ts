export const PASSKEY_NAME_MAX = 40;

// what to call a passkey in Settings: the kind of device that made it, from its
// browser's user agent (order matters: an iPhone's mentions "Mac OS X", and
// Android's "Linux")
export function passkeyName(userAgent: string): string {
  if (/iPhone/.test(userAgent)) return "iPhone";
  if (/iPad/.test(userAgent)) return "iPad";
  if (/Android/.test(userAgent)) return "Android device";
  if (/Macintosh/.test(userAgent)) return "Mac";
  if (/Windows/.test(userAgent)) return "Windows computer";
  if (/CrOS/.test(userAgent)) return "Chromebook";
  if (/Linux/.test(userAgent)) return "Linux computer";
  return "Passkey";
}
