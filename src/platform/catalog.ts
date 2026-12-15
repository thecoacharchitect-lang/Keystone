/**
 * What each module does, what it takes and what it gives back. Used to draft scenarios from a
 * description (and later by the visual builder). Field names are Make's, so drafts and imports
 * look the same.
 */
export interface ModuleDoc {
  title: string;
  /** Mapper fields (rendered with {{ }} formulas). */
  input: string;
  /** Fields later modules can use as {{<id>.<field>}}. */
  output: string;
  /** Needs a connection (parameters.__IMTCONN__) of this app. */
  connection?: string;
  params?: string;
}

export const CATALOG: Record<string, ModuleDoc> = {
  "gateway:CustomWebHook": { title: "Trigger: webhook", input: "(none; first module)", output: "the request's JSON or form fields, plus query parameters; a non-JSON body is {value}" },
  "telegram:WatchUpdates": { title: "Trigger: Telegram bot update", input: "(none; first module)", output: "the Telegram update: message{text,chat{id},from,reply_to_message}, callback_query{data,message}" },
  "scenario-service:StartSubscenario": { title: "Trigger: called by another scenario", input: "(none; first module)", output: "the fields the caller sent" },
  "tca-platform:call": {
    title: "The Coach Architect platform: call",
    input:
      "workspace_id (from the trigger, {{1.workspace_id}}), endpoint (leads | contacts/upsert | activities | memberships/<id>/move | memberships/<id>/exit | approvals | payments | metrics | notify), body (JSON). leads {full_name,email?,phone?,source,tags?,funnel?}; activities {kind,summary,contact_id?|deal_id?|order_id?}; move {stage}; exit {event}; approvals {kind,title,body?,preview_url?,contact_id?,deal_id?,callback_path}; payments {amount,currency,status,provider,provider_ref,contact_id?|deal_id?|quote_id?}; metrics [{day,source,spend,currency,impressions,clicks,leads}]; notify {text,link?}",
    output: "{statusCode, body}: the platform's reply",
  },
  "gateway:WebhookRespond": { title: "Reply to the webhook caller", input: "status (number), body (text), headers [{key,value}]", output: "-" },
  "builtin:BasicRouter": { title: "Router", input: "routes: [{flow:[...]}]; each route runs in order if its first module's filter passes", output: "-" },
  "builtin:BasicFeeder": { title: "Iterator", input: "array", output: "one bundle per item (an item's fields, or {value} for plain values)" },
  "builtin:BasicRepeater": { title: "Repeater", input: "start, repeats, step", output: "{i} per repeat" },
  "builtin:BasicAggregator": { title: "Array aggregator", params: "feeder: id of the module whose bundles to collect", input: "fields to keep from each bundle", output: "{array}" },
  "util:TextAggregator": { title: "Text aggregator", params: "feeder: source module id, rowSeparator: \\n", input: "value", output: "{text}" },
  "util:NumericAggregator": { title: "Numeric aggregator", params: "feeder, function: SUM|AVG|COUNT|MIN|MAX", input: "value", output: "{result}" },
  "util:SetVariables": { title: "Set variables", input: "variables [{name,value}], scope: roundtrip|execution", output: "one field per variable name" },
  "util:SetVariable2": { title: "Set one variable", input: "name, value, scope", output: "{<name>}" },
  "util:GetVariable2": { title: "Get a variable (execution scope)", input: "name", output: "{<name>}" },
  "util:ComposeTransformer": { title: "Compose text", input: "value", output: "{value}" },
  "util:Switcher": { title: "Switch", input: "input, casesTable [{pattern,output}], elseOutput", output: "{output}" },
  "util:FunctionSleep": { title: "Sleep", input: "duration (seconds, max 300)", output: "-" },
  "json:ParseJSON": { title: "Parse JSON", input: "json (text)", output: "the parsed fields (an array gives one bundle per item)" },
  "json:TransformToJSON": { title: "Value to JSON", input: "object", output: "{json}" },
  "json:CreateJSON": { title: "Create JSON", input: "fields", output: "{json}" },
  "builtin:Ignore": { title: "Error handler: ignore", input: "-", output: "ends the failed branch quietly" },
  "builtin:Resume": { title: "Error handler: resume", input: "stand-in output fields", output: "the flow carries on with these" },
  "builtin:Break": { title: "Error handler: fail and retry", input: "-", output: "-" },
  "builtin:Commit": { title: "Error handler: stop quietly", input: "-", output: "-" },
  "datastore:GetRecord": { title: "Data store: get record", params: "datastore: id", input: "key", output: "the record's fields" },
  "datastore:ExistRecord": { title: "Data store: record exists?", params: "datastore", input: "key", output: "{exist}" },
  "datastore:SearchRecord": { title: "Data store: search", params: "datastore", input: "filter [[{a: field, b: value, o: operator}]], limit, sort [{field, order}]", output: "one bundle per record: {key, data{...}}" },
  "datastore:AddRecord": { title: "Data store: add/replace record", params: "datastore", input: "key (empty = new id), data {...}, overwrite", output: "{key, data}" },
  "datastore:UpdateRecord": { title: "Data store: update record", params: "datastore", input: "key, data {...}, upsert", output: "{key, data}" },
  "datastore:DeleteRecord": { title: "Data store: delete record", params: "datastore", input: "key", output: "-" },
  "scenario-service:CallSubscenario": { title: "Call another scenario", params: "scenario: its id; a yes/no 'wait' flag", input: "data {...}", output: "what the called scenario returned" },
  "scenario-service:ReturnData": { title: "Return output to the caller", input: "data {...}", output: "-" },
  "platform:GetSecret": { title: "Read a secret", input: "value: {{secret.<name>}}", output: "{value}" },
  "http:MakeRequest": {
    title: "HTTP request",
    params: "authenticationType: noAuth|apiKeyConnection (apiKeyAccount: connection id)",
    input: "url, method, headers [{name,value}], queryParameters [{name,value}], contentType: json (jsonStringBodyContent) | urlEncoded (urlEncodedBodyContent [{name,value}]) | custom (rawBodyContent, contentTypeValue), parseResponse, stopOnHttpError",
    output: "{statusCode, headers, data}",
  },
  "http:DownloadFile": { title: "Download a file", input: "url", output: "{data (file), fileName, fileSize}" },
  "google-sheets:filterRows": {
    title: "Sheets: search rows",
    connection: "google",
    input: "spreadsheetId, sheetId (tab name), tableFirstRow: A1:Z1, includesHeaders: true, filter [[{a: column letter, b: value, o: operator}]], sortOrder: asc|desc, limit",
    output: "one bundle per row: {`0`,`1`,... (columns from A), __ROW_NUMBER__}; no rows = the route stops",
  },
  "google-sheets:addRow": { title: "Sheets: add row", connection: "google", input: "spreadsheetId, sheetId, tableFirstRow, values {\"0\": col A, \"1\": col B, ...}, valueInputOption: RAW|USER_ENTERED", output: "the values and __ROW_NUMBER__" },
  "google-sheets:updateRow": { title: "Sheets: update row", connection: "google", input: "spreadsheetId, sheetId, rowNumber, values {\"<col index>\": value}; empty values leave the cell as it is", output: "the values set" },
  "google-sheets:clearRow": { title: "Sheets: clear row", connection: "google", input: "spreadsheetId, sheetId, rowNumber, tableFirstRow", output: "-" },
  "google-sheets:makeAPICall": { title: "Sheets: API call", connection: "google", input: "url (relative to https://sheets.googleapis.com/v4/), method, qs [{key,value}], body", output: "{statusCode, body}" },
  "google-calendar:makeApiCall": { title: "Calendar: API call", connection: "google", input: "url (e.g. /v3/freeBusy or /v3/calendars/primary/events?conferenceDataVersion=1), method, body", output: "{statusCode, body}" },
  "google-email:sendAnEmail": { title: "Gmail: send email", connection: "google", input: "to [addresses], cc, bcc, subject, content (HTML), bodyType: rawHtml|text, attachments [{fileName, data}]", output: "{id}" },
  "telegram:SendReplyMessage": { title: "Telegram: send message", connection: "telegram", input: "chatId, text, parseMode: HTML|Markdown|'', disableWebPagePreview, replyMarkup (JSON keyboard)", output: "the sent message {message_id, chat}" },
  "telegram:SendPhoto": { title: "Telegram: send photo", connection: "telegram", input: "chatId, photo (URL, file id, or {fileName,data}), caption", output: "the sent message" },
  "telegram:SendDocument": { title: "Telegram: send document", connection: "telegram", input: "chatId, document, caption", output: "the sent message" },
  "telegram:DownloadFile": { title: "Telegram: download file", connection: "telegram", input: "fileId", output: "{fileName, data}" },
  "telegram:createChatInviteLink": { title: "Telegram: invite link", connection: "telegram", input: "chatId, name, expireDate, memberLimit", output: "{invite_link}" },
  "telegram:UniversalAPICall": { title: "Telegram: API call", connection: "telegram", input: "url (e.g. /answerCallbackQuery), method, body", output: "{statusCode, body}" },
  "whatsapp-business-cloud:sendTemplateMessage": { title: "WhatsApp: template message", connection: "whatsapp", input: "fromId (phone number id), to, messageTemplate: name::lang, body {body_0, body_1, ...}", output: "{messageId}" },
  "whatsapp-business-cloud:sendMessage": { title: "WhatsApp: message", connection: "whatsapp", input: "fromId, to, type: text, text", output: "{messageId}" },
  "anthropic-claude:simpleTextPrompt": { title: "Claude: prompt", input: "model, max_tokens, textPrompt, systemPrompt", output: "{result}" },
  "anthropic-claude:createAMessage": { title: "Claude: message", input: "model, max_tokens, system, messages [{role, content}]", output: "the API reply; {textResponse}" },
  "razorpay:makeAPICall": { title: "Razorpay: API call", connection: "razorpay", input: "url (e.g. /v1/payment_links), method, body", output: "{statusCode, body}" },
  "facebook-pages:CreatePostWithPhotos": { title: "Facebook Page: photo post", connection: "facebook", input: "page_id, message, photos [{data, fileName} or {url}]", output: "{id (post id)}" },
  "facebook-pages:GetPost": { title: "Facebook Page: get post", connection: "facebook", input: "id, page_id", output: "{id, message, full_picture, permalink_url}" },
  "instagram-business:CreatePostPhoto": { title: "Instagram: photo post", connection: "facebook", input: "accountId, image_url (public), caption", output: "{id}" },
  "instagram-business:CreateComment": { title: "Instagram: comment or reply", connection: "facebook", input: "id (media or comment), message", output: "{id}" },
  "instagram-business:GetUserData": { title: "Instagram: public profile", connection: "facebook", input: "accountId (ours), username", output: "{username, name, biography, followers_count, media_count}" },
  "instagram-business:GetUserDataMedia": { title: "Instagram: public posts", connection: "facebook", input: "accountId, username, limit", output: "one bundle per post {permalink, caption, timestamp}" },
  "facebook-insights:GetAdAccountInsights": { title: "Meta Ads: insights", connection: "facebook", input: "adAccount (act_...), level, fields [], date_preset or since/until, time_increment, limit", output: "one bundle per row" },
  "linkedin:ShareImage": { title: "LinkedIn: image post", connection: "linkedin", input: "data (image file), content (text), visibility", output: "{id (post urn)}" },
  "apify:apifyApiCall": { title: "Apify: API call", connection: "apify", input: "url (e.g. /v2/acts/<actor>/runs), method, body", output: "{statusCode, body}" },
  "gateway:CustomMailHook": { title: "Trigger: email to a mailhook", input: "(none; first module)", output: "the email: sender, subject, text, html, attachments" },
  "telegram:TriggerWatchUpdates": { title: "Trigger: Telegram bot update", input: "(none; first module)", output: "the Telegram update" },
  "whatsapp-business-cloud:watchEvents2": { title: "Trigger: WhatsApp message or status", input: "(none; first module)", output: "the WhatsApp event: messages[{from, text{body}}], statuses" },
  "razorpay:paymentcapturedresponse": { title: "Trigger: Razorpay payment captured", input: "(none; first module)", output: "the payment entity: id, amount, email, contact, notes" },
  "tally:watchNewResponse": { title: "Trigger: new Tally form response", input: "(none; first module)", output: "the response: fields[{label, value}]" },
  "instagram-business:NewComment": { title: "Trigger: new Instagram comment", input: "(none; first module)", output: "{id, text, from{username}, media{id}}" },
  "google-email:triggerWatchNewEmails": { title: "Trigger: new Gmail email", input: "(none; first module)", output: "the email: from, subject, text, date" },
  "json:AggregateToJSON": { title: "Aggregate to JSON", params: "feeder: source module id", input: "fields to keep from each bundle", output: "{json}" },
  "builtin:Rollback": { title: "Error: stop and roll back", input: "-", output: "-" },
  "util:SetVariable": { title: "Set one variable (older form)", input: "name, value", output: "{<name>}" },
  "util:GetVariables": { title: "Get variables (execution scope)", input: "variables [{name}]", output: "one field per variable" },
  "datastore:DeleteAll": { title: "Data store: delete all records", params: "datastore", input: "-", output: "-" },
  "datastore:CountRecords": { title: "Data store: count records", params: "datastore", input: "-", output: "{count}" },
  "http:ActionSendData": { title: "HTTP request (form or raw)", input: "url, method, headers [{name,value}], qs [{name,value}], bodyType: raw|x_www_form_urlencoded, data, formFields [{key,value}], parseResponse", output: "{statusCode, headers, data}" },
  "http:ActionSendDataBasicAuth": { title: "HTTP request with basic auth", input: "url, method, headers, bodyType, data, parseResponse", output: "{statusCode, headers, data}" },
  "http:ActionGetFile": { title: "Download a file (older form)", input: "url", output: "{data (file), fileName, fileSize}" },
  "google-sheets:getCell": { title: "Sheets: get cell", connection: "google", input: "spreadsheetId, sheetId, cell (e.g. B2)", output: "{value}" },
  "google-sheets:updateCell": { title: "Sheets: update cell", connection: "google", input: "spreadsheetId, sheetId, cell, value, valueInputOption: RAW|USER_ENTERED", output: "{value}" },
  "google-email:makeAnApiCall": { title: "Gmail: API call", connection: "google", input: "url (e.g. /v1/users/me/messages/send), method, body", output: "{statusCode, body}" },
  "telegram:SendVideo": { title: "Telegram: send video", connection: "telegram", input: "chatId, video (URL, file id, or {fileName,data}), caption", output: "the sent message" },
  "telegram:EditMessageText": { title: "Telegram: edit message", connection: "telegram", input: "chatId, messageId, text, parseMode: HTML|Markdown|'', replyMarkup", output: "the edited message" },
  "telegram:DeleteMessage": { title: "Telegram: delete message", connection: "telegram", input: "chatId, messageId", output: "-" },
  "anthropic-claude:makeAnApiCall": { title: "Claude: API call", input: "url (e.g. /v1/messages), method, body", output: "{statusCode, body}" },
  "ai-tools:Ask": { title: "AI: ask a question", input: "question, text, instructions", output: "{answer}" },
  "make:makeApiCall": { title: "Make: API call (schedule or start a scenario)", connection: "make", input: "url (e.g. /v2/scenarios/<id>/start), method, body", output: "{statusCode, body}" },
  "zoom-user:universal": { title: "Zoom: API call", connection: "zoom", input: "url (e.g. /users/me/meetings), method, qs [{key,value}], body", output: "{statusCode, body}" },
};

export const FILTER_OPERATORS =
  "exist, notexist, text:equal, text:notequal, text:contain, text:notcontain, text:startwith, text:endwith, text:pattern (add :ci for case-insensitive), number:equal|notequal|greater|less|greaterorequal|lessorequal, date:(same as number), boolean:equal|notequal, array:contain|notcontain";

export interface FieldDoc {
  name: string;
  /** What to put in it, from the catalog text. */
  hint: string;
  /** Allowed values, when the catalog lists them as a|b|c. */
  options?: string[];
  /** A list of {key,value} rows, or of anything in [...]. */
  list?: boolean;
}

/** Splits a catalog "input" line into fields: "chatId, text, parseMode: HTML|Markdown" → 3 fields. */
export function fieldsOf(doc: ModuleDoc | undefined): FieldDoc[] {
  if (!doc || /^\(none|^-$/.test(doc.input.trim())) return [];
  const parts: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of doc.input) {
    if ("([{".includes(ch)) depth++;
    if (")]}".includes(ch)) depth = Math.max(0, depth - 1);
    if (ch === "," && depth === 0) {
      parts.push(cur);
      cur = "";
    } else cur += ch;
  }
  parts.push(cur);
  const out: FieldDoc[] = [];
  for (const raw of parts) {
    const p = raw.trim();
    const m = /^([A-Za-z_][\w]*)\s*(.*)$/.exec(p);
    if (!m || out.some((f) => f.name === m[1])) continue;
    const rest = m[2].replace(/^[:=]\s*/, "").trim();
    const f: FieldDoc = { name: m[1], hint: rest };
    const opts = /^([\w'"-]+(?:\s*\|\s*[\w'"-]+)+)/.exec(rest);
    if (opts && m[2].trimStart().startsWith(":")) f.options = opts[1].split("|").map((o) => o.trim().replace(/^''$/, ""));
    if (/^\[/.test(rest)) f.list = true;
    out.push(f);
  }
  return out;
}

