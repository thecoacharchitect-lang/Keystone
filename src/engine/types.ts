import type { Env } from "../env";
import type { RecordStore } from "./store";

/** live: does the work. shadow: runs, logs, sends nothing outside. off: not run. */
export type Mode = "live" | "shadow" | "off";

export type Source = "web" | "telegram" | "razorpay" | "alarm" | "cron" | "hook" | "schedule" | "manual" | "subscenario";

export interface EngineEvent {
  id: string;
  source: Source;
  /** Route name, e.g. "book-call", "alarm-bot", "meeting-alarm". */
  name: string;
  payload: any;
  /** Raw request body, kept for routes that parse it themselves (LG 1). */
  raw?: string;
  receivedAt: string;
}

/** Reply for routes the website waits on (Web 1, 2, 3, 4). */
export interface SyncResponse {
  status: number;
  body: string;
  headers?: Record<string, string>;
}

export interface AlarmPayload {
  automationId: string;
  data?: unknown;
  /** Set by the runner: the alarm was set by a shadow run. */
  shadow?: boolean;
}

export interface AlarmScheduler {
  set(key: string, at: Date, payload: AlarmPayload): Promise<void>;
  cancel(key: string): Promise<void>;
}

export interface Ctx {
  env: Env;
  mode: Mode;
  event: EngineEvent;
  /** Fixed at the start of the run, so a retried run computes the same dates. */
  now: Date;
  fetch: typeof fetch;
  /** A read or an internal step: always runs, is logged, and is not repeated on retry. */
  step<T>(name: string, fn: () => Promise<T>): Promise<T>;
  /**
   * A change outside our own database (message, email, payment link, calendar event).
   * Runs only in live mode; in shadow mode it is logged as planned and `shadowResult` is returned.
   */
  effect<T>(name: string, detail: unknown, fn: () => Promise<T>, shadowResult: T): Promise<T>;
  records: RecordStore;
  alarms: AlarmScheduler;
  log(message: string, data?: unknown): void;
  /**
   * Sends the reply to a website caller now, while the run carries on (Make's "Webhook response"
   * module in the middle of a route). Only the first call counts.
   */
  respond(r: SyncResponse): void;
}

export interface Automation {
  id: string;
  title: string;
  /** The Make scenario this replaces, for the parallel-run comparison. */
  makeScenarioId?: number;
  /** Automations in the same group share one mode (switched live together). */
  group?: string;
  trigger: { source: Source; name: string };
  /** True when the caller waits for the reply (website widgets and forms). */
  sync?: boolean;
  run(ctx: Ctx, payload: any): Promise<SyncResponse | void>;
}

export class SkipRun extends Error {}
