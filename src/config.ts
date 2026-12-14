/** Fixed IDs copied from the Make scenarios. Not secrets. */
export const CONFIG = {
  /** TCA operations sheet (Clients, Leads, Payments, Brands, Websites, Reels). */
  SHEET_ID: "1A3jHDweiOnFk-e49kkNCDrmdN9zMQkjx4YRGS7NVBdk",
  /** Pankaj on the TCA bot: lead, payment and engine alerts. */
  TCA_OWNER_CHAT: "846617254",
  /** Owner of the Meeting Alarm bot (website call alerts, daily summary). */
  ALARM_OWNER_CHAT: "8310321386",
  /** Chats allowed to use the Meeting Alarm bot. */
  ALARM_ALLOWED_CHATS: ["8310321386", "846617254"],
  /** WhatsApp Cloud API phone number id (own business number). */
  WA_PHONE_NUMBER_ID: "1377896432073950",
  WA_GRAPH_VERSION: "v21.0",
  /** Facebook Pages, Instagram and Ads Insights (Meta Graph API). */
  META_GRAPH_VERSION: "v21.0",
  /** LinkedIn versioned REST API (YYYYMM). Versions are retired after about a year: check at staging. */
  LINKEDIN_VERSION: "202611",
  STUDIO_BASE: "https://coach-architect.pages.dev",
  /** Make scenario started by Web 3 for the ₹99 funnel, until MSM moves in Phase 2. */
  MSM_INTAKE_SCENARIO_ID: 7742430,
  MAKE_API_BASE: "https://eu1.make.com/api/v2",
} as const;
