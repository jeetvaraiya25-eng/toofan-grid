# SMS Gateway for Android

Checked against the official docs on 12 December 2026:

- Webhooks: https://docs.sms-gate.app/features/webhooks/
- Public cloud, free, no email required: https://docs.sms-gate.app/getting-started/public-cloud-server/
- Pricing, app and public cloud free: https://docs.sms-gate.app/pricing/

TextBee also has a free webhook, but received messages count against 300 a month and 50 a day. SMS Gateway for Android was selected because the documented cloud path is free without that cap and signs each webhook.

The gateway phone needs an internet connection to forward the webhook. The phone that sends the citizen SMS does not need mobile internet. It does need cellular connectivity. A signed webhook is not, by itself, proof of a carrier delivery.

Phone numbers in the payload are discarded. They are not stored and not logged.

## Phone setup

Use the Android phone that has the Indian SIM. This phone is the gateway. It is not the sender.

1. Install **SMS Gateway** by capcom6. The project page is https://github.com/capcom6/android-sms-gateway. Use the Play Store listing named SMS Gateway, or a release APK from that repository. Do not install a different app that only shares the name.
2. When Android asks for permissions, allow SMS and notifications. Those are required to read an incoming SMS and to keep the cloud connection. Deny contacts, location, camera, microphone, and phone-state if they are offered. This backend does not use the gateway's own phone number.
3. Open the app. Turn on **Cloud Server**.
4. Tap **Start Service**. If a registration dialog appears, leave **Sign Up** selected and confirm. The app creates an anonymous account. No email and no payment.
5. On the Home tab, copy the username and password. They stay on the phone and in your local shell. Do not commit them and do not paste them into chat.
6. Open **Settings → Webhooks → Signing Key**. Copy that key into the repository root `.env` as `SMS_GATEWAY_SIGNING_KEY`. The listener is started from `backend/` and reads `../.env`. `backend/.env` is not the file it loads. Leave the root `.env` out of Git.
7. Optional: copy the device id from the app into `SMS_GATEWAY_DEVICE_ID`. If it is set, webhooks from any other device are rejected.
8. Keep Wi-Fi or mobile data on for this gateway phone. Cloud mode cannot deliver the webhook without internet. The citizen's phone is a different handset.

## Local listener

The public process is the webhook app only. It does not mount operator routes.

```bash
cd backend
DATABASE_URL='sqlite:///./toofan_sms_demo.db' \
.venv/bin/uvicorn app.main:webhook_app --host 127.0.0.1 --port 8004
```

The signing key is read from the repository root `.env`. Do not put it on the command line. `DATABASE_URL` here is only for this process. It keeps the listener off the PostgreSQL URL stored in `.env` when that database is not running.

In another terminal, expose only that port:

```bash
cloudflared tunnel --url http://127.0.0.1:8004
```

The operator API, if you need the review screen, stays on localhost and is not the tunnel target:

```bash
cd backend
DATABASE_URL='sqlite:///./toofan_sms_demo.db' \
OPERATOR_API_TOKEN='the same local token' \
.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8003
```

Do not point the tunnel at port 8000 or 8001. Port 8000 is another application. Port 8001 is an older Toofan process.

Apply migrations before the first request:

```bash
cd backend
DATABASE_URL='sqlite:///./toofan_sms_demo.db' .venv/bin/alembic upgrade head
```

Seed only if this database is new. The seed is synthetic.

## Register the webhook

Replace the tunnel host and the phone credentials. Register only `sms:received`.

```bash
curl -X POST -u 'USERNAME:PASSWORD' \
  -H 'Content-Type: application/json' \
  -d '{"url":"https://TUNNEL-HOST/api/v1/webhooks/android-sms/sms","event":"sms:received"}' \
  https://api.sms-gate.app/3rdparty/v1/webhooks
```

Check it:

```bash
curl -u 'USERNAME:PASSWORD' https://api.sms-gate.app/3rdparty/v1/webhooks
```

## Carrier test

Use a second phone: an Android, iPhone, or keypad phone. Turn off Wi-Fi and mobile data. Leave cellular service on. Send an ordinary SMS to the gateway SIM.

Example, using a synthetic village from the demo seed:

```text
Synthetic Danpur needs 4 relief kits
```

Then, on the machine, with the operator token:

```bash
curl -s -H "Authorization: Bearer $OPERATOR_API_TOKEN" \
  http://127.0.0.1:8003/api/v1/messages?source=android_sms
```

A row there means the signed webhook was stored. It is a confirmed carrier delivery only if that SMS was sent from the second phone with Wi-Fi and mobile data off. The integration detail separates configuration, the historical test on 12 December 2026, and current health. Current health stays unknown until this process has a live check. A historical row does not mean the tunnel is online. The report stays `needs_review` until an operator verifies it. Verified demand changes only after that review.

Idempotency for this gateway is `deviceId` plus `messageId`. A new webhook envelope for the same device and message returns the stored row. A different body for that pair returns 409. A different `messageId` is a different SMS. The listener on port 8004 was not restarted. No second carrier SMS was sent.

When a restart is explicitly authorised, stop only the port 8004 process and its tunnel. Do not stop ports 8000, 8001, or 8003. From `backend/`, run `DATABASE_URL='sqlite:///./toofan_sms_demo.db' .venv/bin/alembic upgrade head` against that listener database, then start `webhook_app` on port 8004 again and open a new tunnel only to that port. Register `sms:received` on the new URL. From a second phone, with Wi-Fi and mobile data off and cellular service on, send one new synthetic SMS such as `Synthetic Danpur needs 4 relief kits`. Confirm one signed row, human review before demand changes, and an audit event that does not contain the message body. Send a separate redelivery only if the gateway provides one. A new SMS is not a replay. An OTP to that SIM must be stored and must not be sent to a model. Until that retest, current health stays unknown.

## Privacy

Use a dedicated SIM that people have agreed to text for disaster reports. The gateway can see every SMS that reaches that SIM, including messages that are not relief requests.

Messages that look like a one-time password, and short numeric codes, are stored locally with a privacy summary and are not sent to Gemini or Featherless. A message that also mentions relief, a kit, a village, help, a flood, or someone trapped is still processed, because withholding it could drop a real request. Phone numbers are discarded. Do not log raw SMS text. Retention is the database row for the active event. There is no separate deletion job. Unrelated personal messages can still be stored if they do not match the password pattern. That is a limit of a phone gateway, not a claim that every private text is filtered.

The sender does not need a smartphone and does not need mobile internet. If the cellular network is down, no SMS arrives.
