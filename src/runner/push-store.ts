// Persisted Web Push subscriptions and VAPID keypair for the hosted generation runner.
import fs from "node:fs";
import path from "node:path";
import { isRecord } from "../engine/shared/value-readers";
import {
  generateVapidKeys,
  isAllowedPushEndpointUrl,
  sendPush,
  type PushResult,
  type PushSubscription,
  type VapidKeys,
} from "./web-push";

export interface StoredSubscription extends PushSubscription {
  label: string;
  createdAt: string;
}

interface StoredPushState {
  version: 1;
  vapid: VapidKeys;
  subscriptions: StoredSubscription[];
}

const VAPID_SUBJECT = "mailto:notifications@de-koi.invalid";
const MAX_SUBSCRIPTIONS = 20;
const MAX_LABEL_LENGTH = 80;

function isValidVapidKeys(value: unknown): value is VapidKeys {
  return (
    isRecord(value) &&
    typeof value.publicKey === "string" &&
    value.publicKey.length > 0 &&
    typeof value.privateKey === "string" &&
    value.privateKey.length > 0 &&
    typeof value.subject === "string" &&
    value.subject.length > 0
  );
}

function parseSubscription(value: unknown): PushSubscription | null {
  if (!isRecord(value)) return null;
  if (typeof value.endpoint !== "string" || !isAllowedPushEndpointUrl(value.endpoint)) return null;
  if (!isRecord(value.keys)) return null;
  const { p256dh, auth } = value.keys;
  if (typeof p256dh !== "string" || !p256dh || typeof auth !== "string" || !auth) return null;
  return { endpoint: value.endpoint, keys: { p256dh, auth } };
}

function parseStoredSubscription(value: unknown): StoredSubscription | null {
  const base = parseSubscription(value);
  if (!base || !isRecord(value)) return null;
  return {
    ...base,
    label: typeof value.label === "string" ? value.label.slice(0, MAX_LABEL_LENGTH) : "",
    createdAt: typeof value.createdAt === "string" && value.createdAt ? value.createdAt : new Date().toISOString(),
  };
}

function loadState(filePath: string): { state: StoredPushState; initialized: boolean } {
  if (fs.existsSync(filePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
      if (isRecord(parsed) && parsed.version === 1 && isValidVapidKeys(parsed.vapid)) {
        const rawSubs = Array.isArray(parsed.subscriptions) ? parsed.subscriptions : [];
        const subscriptions = rawSubs
          .map(parseStoredSubscription)
          .filter((entry): entry is StoredSubscription => entry !== null)
          .slice(-MAX_SUBSCRIPTIONS);
        return {
          state: { version: 1, vapid: parsed.vapid, subscriptions },
          initialized: false,
        };
      }
    } catch {
      // Fall through and initialize a fresh store if the file is unreadable or corrupt.
    }
  }
  return {
    state: { version: 1, vapid: generateVapidKeys(VAPID_SUBJECT), subscriptions: [] },
    initialized: true,
  };
}

export class PushStore {
  private readonly state: StoredPushState;

  static forEnv(env: NodeJS.ProcessEnv = process.env): PushStore {
    const explicitDir = env.DE_KOI_RUNNER_DATA_DIR?.trim();
    const dir =
      explicitDir || path.join(env.DE_KOI_DATA_DIR?.trim() || path.join(process.cwd(), "runner-data"), "runner");
    return new PushStore(path.join(dir, "push.json"));
  }

  constructor(private readonly filePath: string) {
    const loaded = loadState(filePath);
    this.state = loaded.state;
    if (loaded.initialized) this.save();
  }

  get publicKey(): string {
    return this.state.vapid.publicKey;
  }

  get count(): number {
    return this.state.subscriptions.length;
  }

  subscribe(subscription: unknown, label = ""): void {
    const valid = parseSubscription(subscription);
    if (!valid) throw new Error("Invalid push subscription");
    const cleanLabel = (typeof label === "string" ? label.trim() : "").slice(0, MAX_LABEL_LENGTH);
    this.state.subscriptions = this.state.subscriptions.filter((entry) => entry.endpoint !== valid.endpoint);
    this.state.subscriptions.push({
      ...valid,
      label: cleanLabel,
      createdAt: new Date().toISOString(),
    });
    if (this.state.subscriptions.length > MAX_SUBSCRIPTIONS) {
      this.state.subscriptions = this.state.subscriptions.slice(-MAX_SUBSCRIPTIONS);
    }
    this.save();
  }

  unsubscribe(endpoint: string): boolean {
    const before = this.state.subscriptions.length;
    this.state.subscriptions = this.state.subscriptions.filter((entry) => entry.endpoint !== endpoint);
    if (this.state.subscriptions.length === before) return false;
    this.save();
    return true;
  }

  async notifyAll(
    payload: Record<string, unknown>,
    fetchImpl: typeof fetch = fetch,
  ): Promise<{ sent: number; gone: number; failed: number }> {
    const snapshot = [...this.state.subscriptions];
    let sent = 0;
    let gone = 0;
    let failed = 0;
    const expired = new Set<string>();

    for (const sub of snapshot) {
      const result = await this.deliver(sub, payload, fetchImpl);
      if (result === "sent") sent += 1;
      else if (result === "gone") {
        gone += 1;
        expired.add(sub.endpoint);
      } else {
        failed += 1;
      }
    }

    if (expired.size > 0) {
      const before = this.state.subscriptions.length;
      this.state.subscriptions = this.state.subscriptions.filter((entry) => !expired.has(entry.endpoint));
      if (this.state.subscriptions.length !== before) this.save();
    }

    return { sent, gone, failed };
  }

  async notifyOne(
    endpoint: string,
    payload: Record<string, unknown>,
    fetchImpl: typeof fetch = fetch,
  ): Promise<PushResult | "missing"> {
    const sub = this.state.subscriptions.find((entry) => entry.endpoint === endpoint);
    if (!sub) return "missing";
    const result = await this.deliver(sub, payload, fetchImpl);
    if (result === "gone") this.unsubscribe(endpoint);
    return result;
  }

  private async deliver(
    sub: StoredSubscription,
    payload: Record<string, unknown>,
    fetchImpl: typeof fetch,
  ): Promise<PushResult> {
    const device = sub.label || sub.endpoint;
    try {
      const outcome = await sendPush(sub, payload, this.state.vapid, fetchImpl);
      if (outcome.result === "gone") {
        console.warn(`[runner] Push subscription for ${device} expired (HTTP ${outcome.status}); removing device`);
      } else if (outcome.result === "failed") {
        console.warn(`[runner] Push notification for ${device} refused with HTTP ${outcome.status}`);
      }
      return outcome.result;
    } catch (error) {
      console.warn(`[runner] Push delivery failed for ${device}:`, error);
      return "failed";
    }
  }

  private save(): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const tmpPath = `${this.filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(this.state, null, 2), { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tmpPath, this.filePath);
  }
}
