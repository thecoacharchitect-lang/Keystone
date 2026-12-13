import type { Env } from "../env";
import type { AlarmPayload, AlarmScheduler } from "./types";

/**
 * One Durable Object per alarm key ("<mid>-60", "<mid>-15"). It rings at the exact time
 * (Make polled every 2 minutes). On ringing it hands an event to the engine, which checks
 * that the alarm record still exists before doing anything.
 */
export class AlarmTimer implements DurableObject {
  constructor(private state: DurableObjectState, private env: Env) {}

  async fetch(req: Request): Promise<Response> {
    const body = (await req.json()) as { op: "set" | "cancel"; key: string; at?: string; payload?: AlarmPayload };
    if (body.op === "set" && body.at && body.payload) {
      await this.state.storage.put("alarm", { key: body.key, at: body.at, payload: body.payload });
      await this.state.storage.setAlarm(new Date(body.at).getTime());
    } else {
      await this.state.storage.deleteAlarm();
      await this.state.storage.deleteAll();
    }
    return new Response("ok");
  }

  async alarm(): Promise<void> {
    const a = await this.state.storage.get<{ key: string; at: string; payload: AlarmPayload }>("alarm");
    if (!a) return;
    // Imported here so the class has no load-time cycle with the intake module.
    const { acceptAlarm } = await import("./intake");
    await acceptAlarm(this.env, a.key, a.at, a.payload); // throws → the platform retries the alarm
    await this.state.storage.deleteAll();
  }
}

export class DurableAlarmScheduler implements AlarmScheduler {
  constructor(private ns: DurableObjectNamespace) {}
  private stub(key: string) {
    return this.ns.get(this.ns.idFromName(key));
  }
  async set(key: string, at: Date, payload: AlarmPayload) {
    const res = await this.stub(key).fetch("https://alarm/", { method: "POST", body: JSON.stringify({ op: "set", key, at: at.toISOString(), payload }) });
    if (!res.ok) throw new Error(`Alarm set failed: ${res.status}`);
  }
  async cancel(key: string) {
    const res = await this.stub(key).fetch("https://alarm/", { method: "POST", body: JSON.stringify({ op: "cancel", key }) });
    if (!res.ok) throw new Error(`Alarm cancel failed: ${res.status}`);
  }
}

/** For tests: keeps alarms in a map. */
export class MemoryAlarmScheduler implements AlarmScheduler {
  alarms = new Map<string, { at: Date; payload: AlarmPayload }>();
  async set(key: string, at: Date, payload: AlarmPayload) {
    this.alarms.set(key, { at, payload });
  }
  async cancel(key: string) {
    this.alarms.delete(key);
  }
}
