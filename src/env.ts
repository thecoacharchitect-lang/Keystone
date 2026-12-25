/**
 * Everything the engine reads from Cloudflare: bindings, plain vars and secrets.
 * Secrets are set with `wrangler secret put NAME --env <env>`; none live in code.
 */
export interface Env {
  ENVIRONMENT: "staging" | "production" | "test";
  /** Mode for an automation with no row in the automations table. */
  DEFAULT_MODE: "shadow" | "live" | "off";
  CLAUDE_MODEL: string;

  RUNS: Queue<QueueMessage>;
  ALARMS: DurableObjectNamespace;
  STUDIO_KV: KVNamespace;

  // Database
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;

  // Admin API (v1: bearer token; dashboard with two-step login comes next)
  ADMIN_TOKEN: string;

  // Scenario platform: encrypts connection credentials and secrets (base64 of 32 random bytes)
  CONNECTIONS_KEY: string;

  // Telegram
  TELEGRAM_ALARM_BOT_TOKEN: string; // Meeting Alarm bot (website call alerts too)
  TELEGRAM_TCA_BOT_TOKEN: string; // bot that posts in client groups and to Pankaj
  TELEGRAM_WEBHOOK_SECRET: string; // secret_token set with setWebhook

  // Razorpay
  RAZORPAY_KEY_ID?: string;
  RAZORPAY_KEY_SECRET?: string;
  RAZORPAY_WEBHOOK_SECRET: string;
  RAZORPAY_PAGE_URL?: string; // fallback payment page when API keys are not set

  // The Connect buttons for client accounts (secrets)
  META_APP_ID?: string;
  META_APP_SECRET?: string;
  // Instagram Login (no Facebook Page needed): the Instagram app id and secret from the Meta app's Instagram product.
  INSTAGRAM_APP_ID?: string;
  INSTAGRAM_APP_SECRET?: string;
  // LinkedIn sign-in: each client's own app, as secrets LINKEDIN_ID_<client> and LINKEDIN_SECRET_<client>.

  // Google (one OAuth client, one refresh token per connected account)
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  GOOGLE_REFRESH_TOKEN_CALENDAR: string; // director@ calendar
  GOOGLE_REFRESH_TOKEN_GMAIL: string; // account that sends booking and quote emails
  GOOGLE_REFRESH_TOKEN_SHEETS: string; // owner of the TCA operations sheet

  // WhatsApp Cloud API (own number only; customer WhatsApp is paused)
  WHATSAPP_TOKEN: string;

  // Pushover (meeting alarms)
  PUSHOVER_APP_TOKEN: string;
  PUSHOVER_USER_KEY: string;

  // Anthropic
  ANTHROPIC_API_KEY: string;
  /** Model that drafts scenarios from a description (default claude-opus-5-5). */
  DRAFT_MODEL?: string;

  // The Coach Architect platform (separate Worker). Both directions are signed with this secret.
  KEYSTONE_SHARED_SECRET?: string;
  /** Base address of the platform, e.g. https://tca-platform-staging.<sub>.workers.dev */
  PLATFORM_URL?: string;

  // Make, while the migration runs. Each is optional: unset = that call is skipped.
  MAKE_API_TOKEN?: string; // to start MSM 2 (Make scenario) from Web 3
  MAKE_NOTIFY_HOOK_URL?: string; // the relay Web 3 and Web 4 use to alert Pankaj today
  MAKE_NOTIFY_HOOK_KEY?: string;
  MAKE_HOOK_PY2_PAID?: string; // the hook PY 2 pings after a payment

  // Front door: the Make webhook each route relays to while not live.
  MAKE_HOOK_MEETING_ALARM?: string;
  MAKE_HOOK_WEB_AVAILABILITY?: string;
  MAKE_HOOK_WEB_BOOK?: string;
  MAKE_HOOK_WEB_ENQUIRY?: string;
  MAKE_HOOK_WEB_QUOTE?: string;
  MAKE_HOOK_LEAD_CAPTURE?: string;
  MAKE_HOOK_PAYMENT_LINK?: string;
}

/** One queued run. `mode` forces a mode (alarms set by a shadow run ring in shadow). */
export type QueueMessage = { eventId: string; automationId: string; mode?: "live" | "shadow" };
