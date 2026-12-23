import type { Ctx, Mode } from "../engine/types";
import type { Scope } from "./expr";

/** One step of a scenario, in Make's blueprint shape so Make scenarios import unchanged. */
export interface FlowModule {
  id: number;
  module: string; // "app:Module", e.g. "google-sheets:addRow"
  version?: number;
  parameters?: Record<string, any>;
  mapper?: Record<string, any> | null;
  filter?: Filter | null;
  routes?: { flow: FlowModule[] }[];
  onerror?: FlowModule[];
  metadata?: unknown;
}

export interface Filter {
  name?: string;
  /** OR of AND-groups. */
  conditions: { a: string; b?: string; o: string }[][];
}

export interface Blueprint {
  name?: string;
  flow: FlowModule[];
  metadata?: unknown;
}

/** When a scenario runs, in Make's own scheduling shape (times are in the scenario time zone). */
export interface Schedule {
  type: "immediately" | "on-demand" | "indefinitely" | "daily" | "weekly" | "monthly" | "once";
  /** indefinitely: seconds between runs */
  interval?: number;
  /** daily/weekly/monthly: "HH:mm" */
  time?: string;
  /** weekly: 0 = Sunday ... 6 = Saturday */
  days?: number[];
  /** monthly: days of the month */
  dates?: number[];
  /** once: ISO date */
  date?: string;
  /** Only run between these instants (either end may be null). */
  between?: [string | null, string | null];
  /** indefinitely: only within these windows; time = ["HH:mm" from, "HH:mm" to]. */
  restrict?: { days?: number[]; months?: number[]; time?: [string, string] }[];
  maximum_runs_per_minute?: number;
}

export interface Scenario {
  id: string;
  name: string;
  blueprint: Blueprint;
  /** Webhook path: /hook/<hook>. Set for scenarios started by a webhook. */
  hook?: string | null;
  schedule: Schedule;
  tz: string;
  /** Name of the secret holding the Make webhook URL that calls are passed to while not live. */
  relaySecret?: string | null;
  makeScenarioId?: number | null;
  version: number;
  mode?: Mode;
  description?: string;
  nextRunAt?: string | null;
  archived?: boolean;
}

/** Credentials for one connection (a bot token, a Google account, an API key). */
export interface Connection {
  id: string; // Make connection id for imported scenarios, or our own
  app: string; // "telegram", "google", "razorpay", "http-apikey", "anthropic", "whatsapp", "make", ...
  label: string;
  /** Decrypted secret fields, e.g. { token } or { refresh_token } or { key_id, key_secret }. */
  secret: Record<string, string>;
  /** Non-secret settings, e.g. { header: "Authorization", prefix: "Bearer" }. */
  config?: Record<string, string>;
  /** Set on a client's own connection: the platform workspace it belongs to. */
  owner?: string;
}

export interface ModuleIO {
  ctx: Ctx;
  module: FlowModule;
  /** The mapper with every {{formula}} already worked out for this bundle. */
  input: Record<string, any>;
  params: Record<string, any>;
  scope: Scope;
  scenario: Scenario;
  connection(id?: unknown): Promise<Connection>;
  /** Step name for logs and safe retries: "#6 google-sheets:addRow". */
  label: string;
  /** Shared across the whole run: execution-scope variables and the subscenario's return value. */
  state: RunState;
  services: Services;
}

export interface RunState {
  vars: Record<string, unknown>;
  returned?: unknown;
}

/** What modules need from the platform around them. */
export interface Services {
  /** The same services for a run belonging to one client (lets it use that client's connections). */
  forWorkspace?(workspace: string): Services;
  /** A stored connection, decrypted. `id` is ours or the Make connection id it was imported from. */
  connection(id: string): Promise<Connection>;
  /**
   * Runs another scenario with `input` as its trigger bundle. `id` is ours or a Make scenario id.
   * wait=true runs it now and returns what its "Return output" module returned; false queues it.
   * It runs in the caller's mode, so a shadow run never makes a live one.
   */
  callScenario(id: string, input: unknown, wait: boolean, mode: Mode): Promise<unknown>;
  /** Named secrets, available in formulas as {{secret.name}}. */
  secrets(): Promise<Record<string, string>>;
  /**
   * Changes another scenario's schedule or starts it now, when that scenario is on the platform
   * (`id` is ours or a Make scenario id). Returns null when it is not here yet, so the caller can
   * still ask Make. Used for Make API calls such as "run scenario X once at 14:30".
   */
  scenarioControl?(id: string, action: { schedule: Schedule } | { start: true }, mode: Mode): Promise<{ id: string; schedule: Schedule; nextRunAt: string | null } | null>;
}

export interface ModuleImpl {
  /**
   * Returns the bundles this module outputs (one object = one bundle; an array = one per item,
   * which runs the rest of the route once per item; [] = route stops).
   */
  run(io: ModuleIO): Promise<unknown>;
  /** True for modules that change something outside: they only run in live mode. */
  effect?: boolean | ((io: ModuleIO) => boolean);
  /** What a shadow run pretends an effect returned. */
  shadow?: (io: ModuleIO) => unknown;
  /** Runs without being logged or memoized as a step (cheap and repeatable, e.g. reading a secret). */
  inline?: boolean;
  /** Router, aggregator, etc.: handled by the interpreter itself. */
  special?: "router" | "aggregator" | "respond" | "ignore" | "resume" | "break" | "commit" | "rollback";
}

export class ModuleError extends Error {
  constructor(message: string, public output?: unknown) {
    super(message);
  }
}
