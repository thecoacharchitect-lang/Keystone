/**
 * Plain public pages Google's sign-in setup asks for: a home page, a privacy policy and terms.
 * Keystone is a private automation tool of The Coach Architect; these say what it does with Google data.
 */
const page = (title: string, body: string) =>
  new Response(
    `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · Keystone</title>` +
      `<style>body{margin:0;background:#0b1a2c;color:#e7eef7;font:16px/1.6 system-ui,sans-serif}main{max-width:680px;margin:0 auto;padding:48px 20px}h1{font-size:30px;line-height:1.15}a{color:#f5b942}</style></head>` +
      `<body><main>${body}<p><a href="/">Keystone</a> · <a href="/privacy">Privacy</a> · <a href="/terms">Terms</a></p></main></body></html>`,
    { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=3600", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'" } },
  );

export function publicPage(path: string): Response | null {
  if (path === "") {
    return page(
      "Home",
      `<h1>Keystone</h1><p>Keystone is The Coach Architect's private automation platform. It runs our own workflows: website bookings, enquiries, payment confirmations, reminders and messages to clients.</p><p>It is not open for public sign-up. Only The Coach Architect's own accounts connect to it.</p>`,
    );
  }
  if (path === "privacy") {
    return page(
      "Privacy policy",
      `<h1>Privacy policy</h1><p>Keystone is operated by The Coach Architect for its own business use.</p>` +
        `<h2>Google data</h2><p>When an account owner connects a Google account, Keystone stores a sign-in token, encrypted. It uses it only to run that owner's own workflows: reading and writing their Google Sheets, sending and reading email from their Gmail, and managing their Google Calendar events. Keystone does not sell, share or transfer Google data to anyone, does not use it for advertising, and does not use it to train AI models.</p>` +
        `<p>Keystone's use and transfer of information received from Google APIs adheres to the <a href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>, including the Limited Use requirements.</p>` +
        `<h2>Storage and removal</h2><p>Tokens and workflow data are stored encrypted with our hosting providers (Cloudflare and Supabase). An account owner can remove a connection at any time, or revoke access at myaccount.google.com/permissions, after which the token stops working.</p>` +
        `<h2>Contact</h2><p>thecoacharchitect@gmail.com</p>`,
    );
  }
  if (path === "terms") {
    return page(
      "Terms",
      `<h1>Terms</h1><p>Keystone is a private tool used only by The Coach Architect to run its own workflows. It is provided as is, for that use only. Contact: thecoacharchitect@gmail.com</p>`,
    );
  }
  return null;
}
