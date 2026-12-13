import { leadCapture } from "./automations/lead-capture";
import { meetingAlarmDaily, meetingAlarmFire, meetingAlarmIntake } from "./automations/meeting-alarm";
import { paymentLink } from "./automations/payment-link";
import { paymentReceived } from "./automations/payment-received";
import { webAvailability, webBookCall, webCorporateQuote, webEnquiry } from "./automations/web";
import type { Automation, Source } from "./engine/types";

/** Phase 1: the ten Make scenarios that run the business day to day. */
export const AUTOMATIONS: Automation[] = [
  meetingAlarmIntake,
  meetingAlarmFire,
  meetingAlarmDaily,
  webAvailability,
  webBookCall,
  webEnquiry,
  webCorporateQuote,
  leadCapture,
  paymentLink,
  paymentReceived,
];

export const byId = (id: string) => AUTOMATIONS.find((a) => a.id === id);
export const forRoute = (source: Source, name: string) => AUTOMATIONS.filter((a) => a.trigger.source === source && a.trigger.name === name);
