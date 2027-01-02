import { FieldValue } from "firebase-admin/firestore";
import { getMessaging } from "firebase-admin/messaging";
import { onDocumentCreated } from "firebase-functions/v2/firestore";
import { onCall } from "firebase-functions/v2/https";

import { caller, db, num, str } from "./common";

const CHANNEL_ID = "mediport_reminders";

/** Saves or removes an FCM device token for the signed-in user so notifications arrive when the app is closed. */
export const registerFcmToken = onCall(async (req) => {
  const me = await caller(req);
  const token = str((req.data as Record<string, unknown> | undefined)?.token);
  const remove = (req.data as Record<string, unknown> | undefined)?.remove === true;
  if (!token) return { ok: false };

  await db.doc(`users/${me.uid}`).set(
    {
      fcmTokens: remove ? FieldValue.arrayRemove(token) : FieldValue.arrayUnion(token),
      fcmUpdatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  return { ok: true };
});

/** Sends an FCM push notification whenever a notification document is created for an MR/user. */
export const onNotificationCreated = onDocumentCreated("notifications/{id}", async (event) => {
  const snap = event.data;
  if (!snap) return;
  const d = snap.data() as Record<string, unknown>;
  const userId = str(d.userId);
  if (!userId || d.resolved === true) return;

  const userSnap = await db.doc(`users/${userId}`).get();
  if (!userSnap.exists) return;
  const u = userSnap.data() ?? {};
  if (u.active === false) return;
  const tokens = Array.isArray(u.fcmTokens)
    ? (u.fcmTokens as unknown[]).map((t) => str(t)).filter(Boolean)
    : [];
  if (tokens.length === 0) return;

  const type = str(d.type);
  const partyName = str(d.partyName);
  const billNo = str(d.billNo);
  const total = num(d.total);
  const title = str(d.title)
    || (type === "payment_reminder"
      ? `Collect payment · ${partyName}`
      : type === "delivery_assigned"
        ? `Delivery assigned · ${billNo}`
        : "MediPort MR Reminder");
  const body = str(d.message)
    || (type === "payment_reminder"
      ? `Collect ${total > 0 ? `₹${Math.round(total)} ` : ""}from ${partyName}`.trim()
      : type === "delivery_assigned"
        ? `Deliver ${billNo} for ${partyName}`
        : "Tap to view details");

  const res = await getMessaging().sendEachForMulticast({
    tokens,
    notification: { title, body },
    data: {
      notificationId: snap.id,
      type,
      partyId: str(d.partyId),
      orderId: str(d.orderId),
      requestId: str(d.requestId),
    },
    android: {
      priority: "high",
      notification: {
        channelId: CHANNEL_ID,
        sound: "default",
      },
    },
  });

  const staleTokens: string[] = [];
  res.responses.forEach((r, idx) => {
    const code = r.error?.code;
    if (
      !r.success &&
      (code === "messaging/registration-token-not-registered" || code === "messaging/invalid-registration-token")
    ) {
      staleTokens.push(tokens[idx]);
    }
  });
  if (staleTokens.length > 0) {
    await db.doc(`users/${userId}`).set(
      { fcmTokens: FieldValue.arrayRemove(...staleTokens) },
      { merge: true },
    );
  }
});
