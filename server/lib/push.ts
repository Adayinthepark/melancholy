import { buildPushPayload, type PushSubscription } from "@block65/webcrypto-web-push";

export interface StoredPushSubscription {
  id: string;
  memberId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushNotificationPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
}

export function getVapidPublicKey(): string | null {
  const pub = process.env.VAPID_PUBLIC_KEY?.trim();
  const priv = process.env.VAPID_PRIVATE_KEY?.trim();
  const sub = process.env.VAPID_SUBJECT?.trim();
  if (!pub || !priv || !sub) return null;
  return pub;
}

export async function sendWebPush(
  subscription: StoredPushSubscription,
  payload: PushNotificationPayload,
): Promise<{ ok: boolean; gone?: boolean; status?: number }> {
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  const subject = process.env.VAPID_SUBJECT?.trim();
  if (!publicKey || !privateKey || !subject) return { ok: false };

  const target: PushSubscription = {
    endpoint: subscription.endpoint,
    expirationTime: null,
    keys: {
      p256dh: subscription.p256dh,
      auth: subscription.auth,
    },
  };

  try {
    const built = await buildPushPayload(
      {
        data: JSON.stringify(payload),
        options: { ttl: 3600, urgency: "high" },
      },
      target,
      { subject, publicKey, privateKey },
    );
    const response = await fetch(subscription.endpoint, {
      method: built.method,
      headers: built.headers,
      body: built.body,
      redirect: "error",
    });
    if (response.status === 404 || response.status === 410) {
      return { ok: false, gone: true, status: response.status };
    }
    return { ok: response.ok, status: response.status };
  } catch {
    return { ok: false };
  }
}
